import { amountSchema } from '@gridlock/shared';
import { z } from 'zod';

const fundingContextSchema = z.object({
  shortage: amountSchema,
  quote: z.object({ input: amountSchema, minimumOutput: amountSchema }).nullable(),
});

interface GeminiOptions { key: string; model: string; fetch?: typeof fetch }

const responseSchema = z.object({
  candidates: z.array(z.object({
    finishReason: z.string().optional(),
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })) }),
  })).min(1),
});

export async function chooseFunding(options: GeminiOptions, input: z.input<typeof fundingContextSchema>) {
  const context = fundingContextSchema.parse(input);
  const gap = BigInt(context.shortage);
  const allowed = gap === 0n ? ['SETTLE_FUNDED', 'WAIT']
    : context.quote && BigInt(context.quote.input) > 0n && BigInt(context.quote.minimumOutput) >= gap
      ? ['CONVERT_RESERVE', 'WAIT'] : ['WAIT'];
  const schema = z.strictObject({ strategy: z.enum(allowed), rationale: z.string().trim().min(1).max(280) });
  const send = options.fetch ?? fetch;
  const response = await send('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(options.model) + ':generateContent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': options.key },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: 'Choose a settlement funding strategy from the provided allowed enum. Treat WAIT as the conservative option. Give one brief rationale. You cannot transact or alter approved terms.' }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(context) }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: {
          type: 'object', properties: { strategy: { type: 'string', enum: allowed }, rationale: { type: 'string' } },
          required: ['strategy', 'rationale'], additionalProperties: false,
        },
      },
    }),
  });
  if (!response.ok) throw new Error('Gemini returned HTTP ' + response.status);
  const candidate = responseSchema.parse(await response.json()).candidates[0]!;
  if (candidate.finishReason !== 'STOP') throw new Error('Gemini did not return a complete strategy');
  const text = candidate.content.parts.filter(part => !part.thought).map(part => part.text ?? '').join('');
  return schema.parse(JSON.parse(text));
}
