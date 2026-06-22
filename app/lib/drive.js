import { google } from 'googleapis';

function oauthClient() {
  const id = process.env.GOOGLE_DRIVE_OAUTH_CLIENT_ID;
  const secret = process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET;
  const refresh = process.env.GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN;
  if (!id || !secret || !refresh) {
    throw new Error('Google Drive OAuth env vars are not set');
  }
  const oauth = new google.auth.OAuth2(id, secret);
  oauth.setCredentials({ refresh_token: refresh });
  return oauth;
}

function driveClient() {
  return google.drive({ version: 'v3', auth: oauthClient() });
}

async function findFolderIdByPath(folderPath) {
  const drive = driveClient();
  const segments = folderPath.split('/').filter(Boolean);
  let parentId = 'root';
  for (const segment of segments) {
    const q = `'${parentId}' in parents and name = '${segment.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const res = await drive.files.list({ q, fields: 'files(id,name)', pageSize: 1 });
    const folder = res.data.files?.[0];
    if (!folder) throw new Error(`Drive folder not found: ${segment}`);
    parentId = folder.id;
  }
  return parentId;
}

function parseFilenameDate(name) {
  // Accept both `YYYY-MM-DD` (with dashes) and `YYYYMMDD` (compact).
  // The published-folder convention uses `YYYYMMDD_slug.md`.
  const m = name?.match?.(/(\d{4})-?(\d{2})-?(\d{2})/);
  if (!m) return null;
  const [, y, mo, d] = m;
  const iso = `${y}-${mo}-${d}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  return iso;
}

function isStale(parsedDate, modifiedTime) {
  const now = Date.now();
  if (parsedDate) {
    const ageDays = (now - Date.parse(parsedDate)) / 86400000;
    if (ageDays > 14) return true;
  }
  if (modifiedTime) {
    const ageDays = (now - Date.parse(modifiedTime)) / 86400000;
    if (ageDays > 7) return true;
  }
  return false;
}

async function listFilesInFolder(folderPath) {
  const drive = driveClient();
  const folderId = await findFolderIdByPath(folderPath);
  const list = await drive.files.list({
    q: `'${folderId}' in parents and trashed = false and (mimeType = 'application/vnd.google-apps.document' or name contains '.md')`,
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,modifiedTime,mimeType)',
    pageSize: 50,
  });
  return list.data.files || [];
}

function rankCandidates(files) {
  // Sort: files with a parseable filename date first (newest date wins).
  // Among those without a date, fall back to modifiedTime desc.
  return [...files]
    .map((f) => ({ ...f, parsed_date: parseFilenameDate(f.name) }))
    .sort((a, b) => {
      if (a.parsed_date && b.parsed_date) return b.parsed_date.localeCompare(a.parsed_date);
      if (a.parsed_date && !b.parsed_date) return -1;
      if (!a.parsed_date && b.parsed_date) return 1;
      return new Date(b.modifiedTime) - new Date(a.modifiedTime);
    });
}

export async function listRecentArticles(folderPath, limit = 8) {
  const files = await listFilesInFolder(folderPath);
  const ranked = rankCandidates(files);
  const trimmed = ranked.slice(0, limit).map((f) => ({
    id: f.id,
    name: f.name,
    modifiedTime: f.modifiedTime,
    mimeType: f.mimeType,
    parsed_date: f.parsed_date,
    is_stale: isStale(f.parsed_date, f.modifiedTime),
  }));
  return { current: trimmed[0] || null, candidates: trimmed };
}

async function readFileBody(drive, file) {
  if (file.mimeType === 'application/vnd.google-apps.document') {
    const exp = await drive.files.export(
      { fileId: file.id, mimeType: 'text/plain' },
      { responseType: 'text' },
    );
    return exp.data;
  }
  const dl = await drive.files.get({ fileId: file.id, alt: 'media' }, { responseType: 'text' });
  return dl.data;
}

export async function readArticleFromFolder(folderPath, opts = {}) {
  const drive = driveClient();

  if (opts.fileId) {
    const meta = await drive.files.get({
      fileId: opts.fileId,
      fields: 'id,name,modifiedTime,mimeType',
    });
    const file = meta.data;
    const body = await readFileBody(drive, file);
    const parsed_date = parseFilenameDate(file.name);
    return {
      source: 'drive',
      title: file.name.replace(/\.(md|txt)$/i, ''),
      body,
      drive_path: `${folderPath}/${file.name}`,
      drive_file_id: file.id,
      published_at: parsed_date || file.modifiedTime,
      parsed_date,
      is_stale: isStale(parsed_date, file.modifiedTime),
    };
  }

  const { current } = await listRecentArticles(folderPath, 8);
  if (!current) return null;

  const body = await readFileBody(drive, current);
  return {
    source: 'drive',
    title: current.name.replace(/\.(md|txt)$/i, ''),
    body,
    drive_path: `${folderPath}/${current.name}`,
    drive_file_id: current.id,
    published_at: current.parsed_date || current.modifiedTime,
    parsed_date: current.parsed_date,
    is_stale: current.is_stale,
  };
}

// Backwards-compat alias for any caller still using the old name.
export const readLatestArticleFromFolder = readArticleFromFolder;

export async function readOlderArticles(folderPath, { excludeFileId, limit = 8 } = {}) {
  const drive = driveClient();
  const { candidates } = await listRecentArticles(folderPath, limit + 1);
  const filtered = candidates.filter((c) => c.id !== excludeFileId).slice(0, limit);
  const out = [];
  for (const f of filtered) {
    try {
      const body = await readFileBody(drive, f);
      out.push({
        title: f.name.replace(/\.(md|txt)$/i, ''),
        body_excerpt: (body || '').slice(0, 2000),
        drive_file_id: f.id,
        parsed_date: f.parsed_date,
      });
    } catch (err) {
      console.warn(`older article fetch failed for ${f.name}:`, err.message);
    }
  }
  return out;
}

export async function readArticleFromRss(rssUrl) {
  const res = await fetch(rssUrl, { headers: { 'user-agent': 'substack-growth-engine' } });
  if (!res.ok) return null;
  const xml = await res.text();
  const items = xml.split(/<item>/).slice(1);
  if (!items.length) return null;
  const first = items[0];
  const grab = (tag) => {
    const m = first.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
    if (!m) return '';
    return m[1].replace(/<!\[CDATA\[/g, '').replace(/\]\]>/g, '').trim();
  };
  return {
    source: 'substack',
    title: grab('title'),
    body: grab('content:encoded') || grab('description'),
    url: grab('link'),
    published_at: grab('pubDate'),
  };
}
