#!/usr/bin/env node
/**
 * check-connections.js
 *
 * Free connectivity check — run before any pipeline run to verify all
 * external dependencies are reachable and credentials are valid.
 *
 * Usage:
 *   node scripts/check-connections.js
 *
 * Reads env vars from process.env. If running locally, export them first
 * or use: node -r dotenv/config scripts/check-connections.js dotenv_config_path=app/.env.local
 *
 * Costs: < $0.00001 (one Haiku ping to verify the Anthropic API key).
 * Everything else is free.
 */

import { createClient } from '@supabase/supabase-js';
import { google } from 'googleapis';
import Anthropic from '@anthropic-ai/sdk';
import { Resend } from 'resend';
import { SubstackClient } from 'substack-api';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const RESET = '\x1b[0m';
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const BOLD = '\x1b[1m';

function pass(label, detail) {
  console.log(`${GREEN}[PASS]${RESET} ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, detail) {
  console.log(`${RED}[FAIL]${RESET} ${label}${detail ? ` — ${detail}` : ''}`);
}

let anyFailed = false;

async function check(label, fn) {
  try {
    const detail = await fn();
    pass(label, detail);
  } catch (err) {
    fail(label, err.message || String(err));
    anyFailed = true;
  }
}

// --- 1. Supabase ---
async function checkSupabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url) throw new Error('SUPABASE_URL is not set');
  if (!key) throw new Error('SUPABASE_SECRET_KEY is not set');
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.from('runs').select('id').order('triggered_at', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  const count = data?.length ?? 0;
  return `connected${count ? `, most recent run found` : ', no runs yet'}`;
}

// --- 2. Google Drive OAuth ---
async function checkDrive() {
  const id = process.env.GOOGLE_DRIVE_OAUTH_CLIENT_ID;
  const secret = process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET;
  const refresh = process.env.GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN;
  const folderPath = process.env.GOOGLE_DRIVE_ARTICLE_FOLDER || 'Newsletter/Published';
  if (!id) throw new Error('GOOGLE_DRIVE_OAUTH_CLIENT_ID is not set');
  if (!secret) throw new Error('GOOGLE_DRIVE_OAUTH_CLIENT_SECRET is not set');
  if (!refresh) throw new Error('GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN is not set');

  const oauth = new google.auth.OAuth2(id, secret);
  oauth.setCredentials({ refresh_token: refresh });
  const drive = google.drive({ version: 'v3', auth: oauth });

  // Walk the folder path to validate it exists
  const segments = folderPath.split('/').filter(Boolean);
  let parentId = 'root';
  for (const segment of segments) {
    const q = `'${parentId}' in parents and name = '${segment.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const res = await drive.files.list({ q, fields: 'files(id,name)', pageSize: 1 });
    const folder = res.data.files?.[0];
    if (!folder) throw new Error(`Drive folder not found: "${segment}" (full path: ${folderPath})`);
    parentId = folder.id;
  }

  const list = await drive.files.list({
    q: `'${parentId}' in parents and trashed = false`,
    fields: 'files(id,name)',
    pageSize: 10,
  });
  const count = list.data.files?.length ?? 0;
  return `${count} file(s) found in article folder`;
}

// --- 3. Substack cookie ---
async function checkSubstack() {
  const cookie = process.env.SUBSTACK_COOKIE;
  const handle = process.env.OPERATOR_HANDLE || 'your-handle';
  if (!cookie) throw new Error('SUBSTACK_COOKIE is not set');

  // Extract substack.sid for the library
  let sid = cookie.trim();
  if (cookie.includes('substack.sid=')) {
    const m = cookie.match(/substack\.sid=([^;]+)/);
    if (!m) throw new Error('Could not extract substack.sid from SUBSTACK_COOKIE');
    sid = m[1].trim();
  }

  const client = new SubstackClient({ token: sid, publicationUrl: `${handle}.substack.com` });
  const profile = await client.ownProfile();
  if (!profile) throw new Error('ownProfile() returned null — cookie may be expired');

  const iter = profile.notes({ limit: 1 });
  const notes = [];
  for await (const n of iter) { notes.push(n); break; }

  if (!notes.length) return 'cookie valid, 0 notes found (account may be new)';
  return `cookie valid, at least 1 note fetched`;
}

// --- 4. Anthropic API key ---
async function checkAnthropic() {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set');
  const client = new Anthropic({ apiKey: key });
  // Cheapest possible call: 1 output token on Haiku
  await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1,
    messages: [{ role: 'user', content: 'ping' }],
  });
  return 'key valid (< $0.00001 used)';
}

// --- 5. Resend ---
async function checkResend() {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM || 'engine@example.com';
  const to = process.env.RESEND_TO;
  if (!apiKey) throw new Error('RESEND_API_KEY is not set');
  if (!to) throw new Error('RESEND_TO is not set');
  const resend = new Resend(apiKey);
  await resend.emails.send({
    from,
    to,
    subject: 'growth engine: connection test',
    text: 'This is a connection test from check-connections.js. Safe to ignore.',
  });
  return `test email sent to ${to}`;
}

// Warn if a shell-exported SUPABASE_URL is shadowing the one in app/.env.local.
// node --env-file does NOT override already-exported vars, so a stray export
// (e.g. the scheduler's project) silently sends the engine's key to the wrong
// project and fails with a confusing "Invalid API key".
function warnIfEnvShadowed() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const envPath = path.join(__dirname, '..', 'app', '.env.local');
  let fileUrl = null;
  try {
    const line = fs.readFileSync(envPath, 'utf8').split('\n').find((l) => l.startsWith('SUPABASE_URL='));
    if (line) fileUrl = line.slice('SUPABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  } catch {
    return; // no .env.local (e.g. CI) — nothing to compare against
  }
  if (fileUrl && process.env.SUPABASE_URL && process.env.SUPABASE_URL !== fileUrl) {
    console.log(`${YELLOW}${BOLD}[WARN]${RESET} SUPABASE_URL in your shell (${process.env.SUPABASE_URL}) differs from app/.env.local (${fileUrl}).`);
    console.log(`${YELLOW}       A shell export shadows --env-file. Run: ${BOLD}unset SUPABASE_URL SUPABASE_SECRET_KEY${RESET}${YELLOW} or open a fresh terminal.${RESET}\n`);
  }
}

// --- Run all checks ---
async function main() {
  console.log(`${BOLD}growth engine - connection check${RESET}\n`);
  warnIfEnvShadowed();
  await check('Supabase', checkSupabase);
  await check('Google Drive OAuth', checkDrive);
  await check('Substack cookie', checkSubstack);
  await check('Anthropic API key', checkAnthropic);
  await check('Resend', checkResend);

  console.log('');
  if (anyFailed) {
    console.log(`${RED}${BOLD}One or more checks failed. Fix the issues above before running the pipeline.${RESET}`);
    process.exit(1);
  } else {
    console.log(`${GREEN}${BOLD}All checks passed. Ready to run the pipeline.${RESET}`);
    process.exit(0);
  }
}

main().catch((err) => {
  console.error('Unexpected error in check-connections.js:', err);
  process.exit(1);
});
