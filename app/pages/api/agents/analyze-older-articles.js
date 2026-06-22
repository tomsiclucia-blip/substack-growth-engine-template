import { requireAuth } from '../../../lib/auth';
import { runAgent } from '../../../lib/claude';
import { readOlderArticles } from '../../../lib/drive';
import { config } from '../../../lib/config';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  const excludeFileId = req.body?.exclude_drive_file_id || null;

  try {
    const olderArticles = await readOlderArticles(config.driveArticleFolder, {
      excludeFileId,
      limit: 8,
    });

    if (!olderArticles.length) {
      return res.status(200).json({
        older_articles_md: '(no evergreen pool yet — this is the first or second article)',
        count: 0,
      });
    }

    const userInput = JSON.stringify(olderArticles, null, 2);

    const { text } = await runAgent({
      systemPromptPath: 'system/analyze-older-articles.md',
      userInput,
      maxTokens: 4000,
    });

    return res.status(200).json({
      older_articles_md: text,
      count: olderArticles.length,
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}
