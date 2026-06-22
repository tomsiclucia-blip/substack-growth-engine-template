import { requireAuth } from '../../../lib/auth';
import { listRecentArticles } from '../../../lib/drive';
import { config } from '../../../lib/config';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'GET') return res.status(405).end();

  try {
    const { current, candidates } = await listRecentArticles(config.driveArticleFolder, 8);
    return res.status(200).json({
      folder: config.driveArticleFolder,
      current,
      candidates,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
