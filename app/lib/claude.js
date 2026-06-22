import Anthropic from '@anthropic-ai/sdk';
import fs from 'fs';
import path from 'path';
import { modelForAgent } from './config';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const PROMPTS_DIR = path.join(process.cwd(), 'prompts');

export function readPrompt(relativePath) {
  return fs.readFileSync(path.join(PROMPTS_DIR, relativePath), 'utf8');
}

export async function runAgent({
  systemPromptPath,
  userInput,
  // Default model is chosen per-agent from systemPromptPath (Haiku for the 3
  // low-risk analysis agents, Sonnet otherwise). An explicit model arg wins.
  model = modelForAgent(systemPromptPath),
  maxTokens = 16000,
}) {
  const system = readPrompt(systemPromptPath);

  const res = await client.messages.create({
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: userInput }],
  });

  const text = res.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');

  return { text, usage: res.usage };
}
