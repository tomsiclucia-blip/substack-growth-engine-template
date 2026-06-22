import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

// Returns a short stable hash of the given files' concatenated contents.
// Use this to version cached agent outputs — when the prompt or core logic
// behind a cached result changes, the hash changes, the cache row becomes
// invalid, and the next read recomputes from scratch.
//
// Paths are relative to process.cwd() (which on Vercel is the app/ root
// because Root Directory is set to app/).
export function promptVersion(relativePaths) {
  const hash = crypto.createHash('sha256');
  for (const rel of relativePaths) {
    try {
      const buf = fs.readFileSync(path.join(process.cwd(), rel));
      hash.update(rel);
      hash.update(buf);
    } catch (err) {
      // Missing file: include the error so a typo in the path doesn't
      // silently degrade to "every read invalidates".
      hash.update(`MISSING:${rel}:${err.message}`);
    }
  }
  return hash.digest('hex').slice(0, 16);
}
