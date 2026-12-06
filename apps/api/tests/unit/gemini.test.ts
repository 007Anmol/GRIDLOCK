import { expect, it, vi } from 'vitest';
import { chooseFunding } from '../../src/integrations/llm/gemini.js';

const replied = (strategy: string) => new Response(JSON.stringify({
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ strategy, rationale: 'fixture' }) }] } }],
}));

it('accepts structured conversion only with a policy-eligible route', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(replied('CONVERT_RESERVE'));
  const result = await chooseFunding({ key: 'fixture', model: 'fixture-model', fetch: request }, {
    shortage: '18', quote: { input: '500', minimumOutput: '18' },
  });
  expect(result.strategy).toBe('CONVERT_RESERVE');
  expect(request.mock.calls[0]?.[1]?.headers).toMatchObject({ 'x-goog-api-key': 'fixture' });
  expect(request.mock.calls[0]?.[0]).not.toContain('?');
});

it('rejects a provider decision that ignores the funding minimum', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(replied('CONVERT_RESERVE'));
  await expect(chooseFunding({ key: 'fixture', model: 'fixture-model', fetch: request }, {
    shortage: '18', quote: { input: '500', minimumOutput: '17' },
  })).rejects.toThrow();
});
