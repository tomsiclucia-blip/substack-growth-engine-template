export function checkApiKey(req) {
  const expected = process.env.API_SECRET_KEY;
  const provided = req.headers['x-api-key'];
  return Boolean(expected) && provided === expected;
}

export function checkCronAuth(req) {
  const secret = process.env.CRON_SECRET;
  const header = req.headers['authorization'];
  return Boolean(secret) && header === `Bearer ${secret}`;
}

export function requireAuth(req, res) {
  if (checkCronAuth(req) || checkApiKey(req)) return true;
  res.status(401).json({ error: 'unauthorized' });
  return false;
}
