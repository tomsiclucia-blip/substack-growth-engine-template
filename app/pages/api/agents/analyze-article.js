import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { runAgent } from '../../../lib/claude';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  try {
    const { article_id } = req.body || {};

    let article = null;
    if (article_id) {
      const { data } = await supabase.from('articles').select('*').eq('id', article_id).maybeSingle();
      article = data;
    } else {
      const { data } = await supabase
        .from('articles')
        .select('*')
        .order('ingested_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      article = data;
    }

    if (!article) return res.status(404).json({ error: 'no article found; ingest one first via /api/articles/ingest' });

    const userInput = `TITLE: ${article.title}\n\nBODY:\n${article.body}`;
    const { text } = await runAgent({
      systemPromptPath: 'system/analyze-article.md',
      userInput,
      maxTokens: 4000,
    });

    return res.status(200).json({ article_angles_md: text, article_id: article.id });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}
