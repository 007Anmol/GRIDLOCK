import { expect, it } from 'vitest';
import { calculateClearing } from '../../src/engine/netting.js';
import { referenceDashboard } from '../../src/modules/dashboard.js';

it('clears the reference cycle deterministically and retains the residual cash shortfall', () => {
  const { participants, obligations, proposals } = referenceDashboard();
  const proposal = proposals[0]!;
  expect(proposal).toMatchObject({ gross: '270', net: '20', offset: '250', reductionBps: 9259 });
  expect(proposal.cycleEdgeIds).toHaveLength(3);
  expect(proposal.positions.map(position => [position.net, position.shortfall])).toEqual([['-20', '18'], ['10', '0'], ['10', '0']]);
  expect(proposal.transfers.map(leg => leg.amount)).toEqual(['10', '10']);
  expect(calculateClearing([...obligations].reverse(), [...participants].reverse(), 1000)).toEqual(proposals);
});

it('excludes lack of consent, future maturity and expired obligations', () => {
  const { participants, obligations } = referenceDashboard();
  expect(calculateClearing([
    { ...obligations[0]!, nettingConsent: false },
    { ...obligations[1]!, dueAt: 2000 },
    { ...obligations[2]!, validUntil: 1000 },
  ], participants, 1000)).toEqual([]);
});

it('never nets across different assets and rejects duplicate IDs before filtering', () => {
  const { participants, obligations } = referenceDashboard();
  const changed = { ...obligations[0]!, asset: participants[0]!.wallet };
  expect(calculateClearing([changed, ...obligations.slice(1)], participants, 1000)).toHaveLength(2);
  expect(() => calculateClearing([...obligations, { ...obligations[0]!, state: 'CANCELLED' }], participants, 1000)).toThrow('Duplicate obligation');
});
