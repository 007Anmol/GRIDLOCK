import OpenAI from 'openai';
import { amountSchema, parseAmount, serializeAmount } from '@gridlock/shared';
import { z } from 'zod';

const funds = z.strictObject({ netPayable: amountSchema, availableBalance: amountSchema });
export const decisionSchema = z.strictObject({
  strategy: z.enum(['SETTLE_IMMEDIATELY', 'CONVERT_RESERVE_ASSET', 'WAIT_FOR_LIQUIDITY', 'REJECT']),
  fundingShortage: amountSchema, rationale: z.string().min(1).max(400),
});

export function calculateFundingShortage(input: unknown) {
  const { netPayable, availableBalance } = funds.parse(input);
  const difference = parseAmount(netPayable) - parseAmount(availableBalance);
  return { fundingShortage: serializeAmount(difference > 0n ? difference : 0n) };
}

export function validateSmokeDecision(input: unknown, expected: string) {
  const decision = decisionSchema.parse(input);
  if (decision.fundingShortage !== expected || (expected !== '0' && decision.strategy === 'SETTLE_IMMEDIATELY')) {
    throw new Error('Decision conflicts with the verified tool result');
  }
  return decision;
}

export async function runModelProbe(apiKey: string, model: string) {
  const client = new OpenAI({ apiKey, maxRetries: 0, timeout: 15000 });
  const tool = {
    type: 'function' as const, name: 'calculateFundingShortage',
    description: 'Compute the settlement shortfall from integer base-unit amounts.',
    strict: true, parameters: { type: 'object', additionalProperties: false,
      properties: { netPayable: { type: 'string' }, availableBalance: { type: 'string' } },
      required: ['netPayable', 'availableBalance'] },
  };
  const observed = await client.responses.create({
    model, input: 'Call calculateFundingShortage using netPayable "20" and availableBalance "2". The reserve and suitable authorized quote are simulated. No transactions can be submitted.',
    tools: [tool], tool_choice: { type: 'function', name: tool.name }, parallel_tool_calls: false,
  });
  const calls = observed.output.filter(item => item.type === 'function_call');
  const call = calls[0];
  if (calls.length !== 1 || !call || call.name !== tool.name) throw new Error('Expected one funding tool call');
  const args = funds.parse(JSON.parse(call.arguments));
  if (args.netPayable !== '20' || args.availableBalance !== '2') throw new Error('Unexpected funding inputs');
  const result = calculateFundingShortage(args);
  const decision = await client.responses.create({
    model, previous_response_id: observed.id,
    input: [{ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) }],
    instructions: 'Select a strategy consistent with the tool result. Reserve and quote are simulated. Give a brief rationale.',
    text: { format: { type: 'json_schema', name: 'smoke_decision', strict: true, schema: z.toJSONSchema(decisionSchema) } },
  });
  return validateSmokeDecision(JSON.parse(decision.output_text), result.fundingShortage);
}
