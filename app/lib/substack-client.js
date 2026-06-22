import { SubstackClient } from 'substack-api';

const cookie = process.env.SUBSTACK_COOKIE;
const handle = process.env.OPERATOR_HANDLE || 'your-handle';

// The library wants ONLY the substack.sid value as `token`, not the full
// cookie header. Custom fetch helpers below still use the full cookie
// (Cloudflare needs cf_clearance + __cf_bm too).
function extractSid(fullCookie) {
  if (!fullCookie) return null;
  if (!fullCookie.includes(';') && !fullCookie.includes('substack.sid=')) {
    return fullCookie.trim();
  }
  const match = fullCookie.match(/substack\.sid=([^;]+)/);
  return match ? match[1].trim() : null;
}

let _client = null;
function client() {
  if (!_client) {
    if (!cookie) throw new Error('SUBSTACK_COOKIE is not set');
    const sid = extractSid(cookie);
    if (!sid) throw new Error('Could not extract substack.sid from SUBSTACK_COOKIE');
    _client = new SubstackClient({ token: sid, publicationUrl: `${handle}.substack.com` });
  }
  return _client;
}

async function ownProfile() {
  const c = client();
  return c.ownProfile();
}

async function profileByHandle(targetHandle) {
  const c = client();
  try {
    const p = await c.profileForSlug(targetHandle);
    return { profile: p, error: null };
  } catch (err) {
    console.warn(`profileForSlug failed for "${targetHandle}":`, err.message);
    return { profile: null, error: err.message };
  }
}

async function collectAsyncIterable(iter, limit) {
  const out = [];
  for await (const item of iter) {
    out.push(item);
    if (limit && out.length >= limit) break;
  }
  return out;
}

function shapeNote(note, restacks, replies) {
  return {
    substack_note_id: String(note.id),
    content: note.body || '',
    published_at: note.publishedAt ? new Date(note.publishedAt).toISOString() : null,
    likes: note.likesCount ?? 0,
    restacks: restacks ?? 0,
    replies: replies ?? 0,
  };
}

function shapeBatch(notes) {
  // Sync map. likesCount comes from the library; restacks/replies stay at 0
  // for v1. We previously fetched those via /api/v1/comment/{id} but that
  // helper was silently dropping the whole batch. Skipping enrichment is
  // strictly better than returning empty.
  return notes
    .map((n) => {
      try { return shapeNote(n, 0, 0); }
      catch (_) { return null; }
    })
    .filter(Boolean);
}

export async function getMyRecentNotes({ limit = 50 } = {}) {
  const profile = await ownProfile();
  if (!profile?.notes) return [];
  const notes = await collectAsyncIterable(profile.notes({ limit }), limit);
  return shapeBatch(notes);
}

export async function getProfileNotes(targetHandle, { limit = 20 } = {}) {
  const { profile } = await profileByHandle(targetHandle);
  if (!profile?.notes) return [];
  const notes = await collectAsyncIterable(profile.notes({ limit }), limit);
  return shapeBatch(notes);
}

// Like getProfileNotes but also returns identifying metadata about the resolved
// profile and the library error message if lookup failed, so the caller can
// show exactly what the library found (or what it complained about).
export async function getProfileWithMeta(targetHandle, { limit = 20 } = {}) {
  const { profile, error: resolveError } = await profileByHandle(targetHandle);
  const meta = profile
    ? { id: profile.id, name: profile.name, handle: profile.handle, slug: profile.slug, url: profile.url }
    : null;
  if (!profile?.notes) return { meta, notes: [], resolveError };
  const notes = await collectAsyncIterable(profile.notes({ limit }), limit);
  return { meta, notes: shapeBatch(notes), resolveError: null };
}

export async function resolveProfileHandle(displayName) {
  // best-effort: search substack profiles by display name.
  // not in the library; fallback to manual entry via competitors table.
  try {
    const c = client();
    if (typeof c.searchProfiles === 'function') {
      const results = await c.searchProfiles(displayName);
      if (results?.[0]) return { handle: results[0].handle, publicationUrl: results[0].url };
    }
  } catch (_) {}
  return null;
}

// --- Custom fetch fallbacks ---------------------------------------------
// The community library exposes likesCount but not restacks or replies counts.
// These helpers call Substack's internal endpoints directly using the cookie.
// Endpoints discovered via DevTools; subject to change.

const SUBSTACK_BASE = 'https://substack.com/api/v1';
const HEADERS = {
  'content-type': 'application/json',
  'user-agent': 'Mozilla/5.0',
  accept: 'application/json',
};

async function substackGet(pathStr) {
  try {
    const res = await fetch(`${SUBSTACK_BASE}${pathStr}`, {
      headers: { ...HEADERS, cookie },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

export async function getRestacksCount(noteId) {
  // TODO: confirm endpoint. Substack's note detail returns a `restacks` count
  // under different keys in different API versions. This is a best-effort stub.
  const data = await substackGet(`/comment/${noteId}`);
  if (!data) return 0;
  return (
    data.restacks ??
    data.restack_count ??
    data.comment?.restacks ??
    data.comment?.restack_count ??
    0
  );
}

export async function getRepliesCount(note) {
  // Count child comments. The library's note.comments() is an async generator,
  // but iterating it is one network call per note. For batch use, prefer
  // the detail endpoint above which usually includes a reply count.
  const data = await substackGet(`/comment/${note.id}`);
  if (!data) return 0;
  return (
    data.replies_count ??
    data.replyCount ??
    data.comment?.replies_count ??
    data.children_count ??
    0
  );
}
