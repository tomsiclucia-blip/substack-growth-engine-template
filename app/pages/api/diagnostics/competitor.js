import { requireAuth } from '../../../lib/auth';
import { SubstackClient } from 'substack-api';

function extractSid(fullCookie) {
  if (!fullCookie) return null;
  if (!fullCookie.includes(';') && !fullCookie.includes('substack.sid=')) {
    return fullCookie.trim();
  }
  const match = fullCookie.match(/substack\.sid=([^;]+)/);
  return match ? match[1].trim() : null;
}

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  const handle = req.query.handle;
  if (!handle) return res.status(400).json({ error: 'handle query param required' });

  const out = {
    handle,
    steps: [],
    library_methods: [],
    profile_fields: null,
    notes_iteration: null,
    error: null,
  };

  try {
    const cookie = process.env.SUBSTACK_COOKIE;
    const sid = extractSid(cookie);
    if (!sid) {
      out.error = 'Could not extract substack.sid from SUBSTACK_COOKIE';
      return res.status(500).json(out);
    }
    out.steps.push('extracted substack.sid');

    const client = new SubstackClient({
      token: sid,
      publicationUrl: `${process.env.OPERATOR_HANDLE || 'your-handle'}.substack.com`,
    });
    out.steps.push('created SubstackClient');

    out.library_methods = Object.getOwnPropertyNames(Object.getPrototypeOf(client))
      .filter((m) => typeof client[m] === 'function' && m !== 'constructor');

    let profile;
    try {
      profile = await client.profileForSlug(handle);
      out.steps.push('profileForSlug returned');
    } catch (err) {
      out.error = `profileForSlug threw: ${err.message}`;
      return res.status(200).json(out);
    }

    if (!profile) {
      out.error = 'profileForSlug returned null/undefined';
      return res.status(200).json(out);
    }

    out.profile_fields = {
      id: profile.id,
      name: profile.name,
      handle: profile.handle,
      slug: profile.slug,
      url: profile.url,
      has_notes_method: typeof profile.notes === 'function',
      has_posts_method: typeof profile.posts === 'function',
    };

    if (typeof profile.notes !== 'function') {
      out.error = 'profile has no notes() method';
      return res.status(200).json(out);
    }

    const collected = [];
    let iterError = null;
    try {
      for await (const note of profile.notes({ limit: 5 })) {
        collected.push({
          id: note.id,
          body_preview: (note.body || '').slice(0, 100),
          likesCount: note.likesCount,
          publishedAt: note.publishedAt,
        });
        if (collected.length >= 5) break;
      }
    } catch (err) {
      iterError = err.message;
    }

    out.notes_iteration = {
      collected_count: collected.length,
      error: iterError,
      sample: collected,
    };

    return res.status(200).json(out);
  } catch (err) {
    out.error = `top-level: ${err.message}`;
    return res.status(500).json(out);
  }
}
