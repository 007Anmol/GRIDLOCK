import { expect, it } from 'vitest';
import { calculateFundingShortage, validateSmokeDecision } from '../../src/integrations/llm/smoke-decision.js';

it('calculates the fixture in exact units, with a floor of zero', () => {
  expect(calculateFundingShortage({ netPayable: '20', availableBalance: '2' })).toEqual({ fundingShortage: '18' });
  expect(calculateFundingShortage({ netPayable: '20', availableBalance: '21' })).toEqual({ fundingShortage: '0' });
  expect(() => calculateFundingShortage({ netPayable: 20, availableBalance: '2' })).toThrow();
});

it('validates mocked decisions, rejecting unsupported or contradictory responses', () => {
  const sample = { strategy: 'CONVERT_RESERVE_ASSET', fundingShortage: '18', rationale: 'Use a simulated permitted quote.' };
  expect(validateSmokeDecision(sample, '18')).toEqual(sample);
  expect(() => validateSmokeDecision({ ...sample, strategy: 'UNKNOWN' }, '18')).toThrow();
  expect(() => validateSmokeDecision({ ...sample, strategy: 'SETTLE_IMMEDIATELY' }, '18')).toThrow();
  expect(() => validateSmokeDecision({ ...sample, fundingShortage: '19' }, '18')).toThrow();
});
