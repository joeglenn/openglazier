import { z } from 'zod';
import { ExternalServiceError } from '../errors.js';

/** LlmDrafter port (spec §2.4, G7): any OpenAI-compatible chat endpoint; drafts are never sent by themselves. */
export interface LlmDrafter {
  draft(system: string, prompt: string): Promise<string>;
}

const TIMEOUT_MS = 20_000;
const Completion = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});

export function createLlmDrafter(o: {
  baseUrl: string;
  model: string;
  apiKey: string | null;
  fetch?: typeof fetch;
}): LlmDrafter {
  const doFetch = o.fetch ?? fetch;
  return {
    async draft(system, prompt) {
      let res: Response;
      try {
        res = await doFetch(`${o.baseUrl}/v1/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(o.apiKey === null ? {} : { authorization: `Bearer ${o.apiKey}` }),
          },
          body: JSON.stringify({
            model: o.model,
            max_tokens: 400,
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: prompt },
            ],
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err) {
        throw new ExternalServiceError('llm', true, 'The drafting model did not answer', {
          cause: err,
        });
      }
      const body = res.ok ? Completion.safeParse(await res.json().catch(() => null)) : null;
      if (!body?.success) {
        throw new ExternalServiceError(
          'llm',
          true,
          `The drafting model answered ${String(res.status)}`,
        );
      }
      return body.data.choices[0]?.message.content.trim() ?? '';
    },
  };
}

export function createFakeLlmDrafter(text: string): LlmDrafter & {
  readonly calls: { system: string; prompt: string }[];
} {
  const calls: { system: string; prompt: string }[] = [];
  return {
    calls,
    draft(system, prompt) {
      calls.push({ system, prompt });
      return Promise.resolve(text);
    },
  };
}
