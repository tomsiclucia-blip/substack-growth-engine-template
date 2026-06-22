import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { runAgent } from '../../../lib/claude';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  try {
    const { data: notes } = await supabase
      .from('my_notes')
      .select('content, likes, restacks, replies, published_at, topic, format, word_count')
      .order('published_at', { ascending: false })
      .limit(60);

    const { text } = await runAgent({
      systemPromptPath: 'system/analyze-past.md',
      userInput: JSON.stringify({ notes }, null, 2),
      maxTokens: 4000,
    });

    return res.status(200).json({ past_patterns_md: text, sample_size: notes?.length || 0 });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}
