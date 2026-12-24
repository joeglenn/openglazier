import { describe, expect, it } from 'vitest';
import { ExternalServiceError } from '../errors.js';
import { createLlmDrafter } from './llm-drafter.js';

describe('LlmDrafter', () => {
  it('posts an OpenAI-style chat request and returns the trimmed text; a bad answer is a 503', async () => {
    const calls: RequestInit[] = [];
    const answers = [
      Response.json({ choices: [{ message: { content: '  Hi Jo, see you Tuesday.\n' } }] }),
      new Response('nope', { status: 500 }),
    ];
    const llm = createLlmDrafter({
      baseUrl: 'http://llm.example.com',
      model: 'm',
      apiKey: 'k',
      fetch: (url, init) => {
        expect(url).toBe('http://llm.example.com/v1/chat/completions');
        calls.push(init ?? {});
        return Promise.resolve(answers.shift() ?? new Response('', { status: 500 }));
      },
    });
    expect(await llm.draft('sys', 'prompt')).toBe('Hi Jo, see you Tuesday.');
    expect(calls[0]?.headers).toMatchObject({ authorization: 'Bearer k' });
    expect(JSON.parse(calls[0]?.body as string)).toEqual({
      model: 'm',
      max_tokens: 400,
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'prompt' },
      ],
    });
    await expect(llm.draft('sys', 'prompt')).rejects.toBeInstanceOf(ExternalServiceError);
  });
});
