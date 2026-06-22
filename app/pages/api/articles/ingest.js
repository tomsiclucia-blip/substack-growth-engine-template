import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { readArticleFromFolder, readArticleFromRss } from '../../../lib/drive';
import { config } from '../../../lib/config';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  const source = req.query.source || 'auto';
  const fileId = req.body?.file_id;

  try {
    let article = null;

    if (source === 'drive' || source === 'auto' || fileId) {
      try {
        article = await readArticleFromFolder(config.driveArticleFolder, fileId ? { fileId } : {});
      } catch (err) {
        if (source === 'drive' || fileId) return res.status(500).json({ error: `drive: ${err.message}` });
        console.warn('drive ingest failed, falling back to rss:', err.message);
      }
    }

    if (!article && (source === 'substack' || source === 'auto')) {
      article = await readArticleFromRss(config.rssUrl);
    }

    if (!article || !article.body || article.body.length < 200) {
      return res.status(404).json({ error: 'no article found or body too short' });
    }

    const { data, error } = await supabase
      .from('articles')
      .insert({
        source: article.source,
        title: article.title,
        body: article.body,
        url: article.url || null,
        drive_path: article.drive_path || null,
        drive_file_id: article.drive_file_id || null,
        published_at: article.published_at || null,
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({
      article: {
        ...data,
        is_stale: article.is_stale || false,
        parsed_date: article.parsed_date || null,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}
