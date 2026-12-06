import {
  maxLegAmount, maxObligations, maxParticipants, obligationSchema, parseAmount, serializeAmount,
} from '@gridlock/shared';
import type { ClearingProposal, Obligation, Participant } from '@gridlock/shared';

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function reachable(start: string, graph: ReadonlyMap<string, readonly string[]>): Set<string> {
  const seen = new Set([start]);
  const queue = [start];
  for (const wallet of queue) {
    for (const next of graph.get(wallet) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

export function calculateClearing(
  obligations: readonly Obligation[], participants: readonly Participant[], asOf: number,
): ClearingProposal[] {
  if (!Number.isSafeInteger(asOf) || asOf < 0) throw new Error('Invalid clearing time');
  const wallets = new Map(participants.map(participant => [participant.wallet, participant]));
  if (wallets.size !== participants.length || new Set(participants.map(participant => participant.id)).size !== participants.length) {
    throw new Error('Duplicate participant wallet or ID');
  }
  const uniqueIds = new Set<string>();
  const books = new Map<string, Obligation[]>();
  for (const raw of obligations) {
    const obligation = obligationSchema.parse(raw);
    if (uniqueIds.has(obligation.id)) throw new Error('Duplicate obligation');
    uniqueIds.add(obligation.id);
    if (obligation.state !== 'ACTIVE' || !obligation.nettingConsent || obligation.dueAt > asOf || obligation.validUntil <= asOf) continue;
    if (
      obligation.createdAt > obligation.dueAt || obligation.dueAt > obligation.validUntil
      || obligation.debtor === obligation.creditor || wallets.get(obligation.debtor)?.id !== obligation.debtorId
      || wallets.get(obligation.creditor)?.id !== obligation.creditorId
    ) throw new Error('Invalid obligation participant or timing');
    const key = obligation.chainId + ':' + obligation.asset;
    const book = books.get(key) ?? [];
    book.push(obligation);
    books.set(key, book);
  }
  return [...books.entries()].sort(([a], [b]) => compare(a, b)).flatMap(([, book]) => {
    const neighbors = new Map<string, string[]>();
    for (const { debtor, creditor } of book) {
      neighbors.set(debtor, [...(neighbors.get(debtor) ?? []), creditor]);
      neighbors.set(creditor, [...(neighbors.get(creditor) ?? []), debtor]);
    }
    const visited = new Set<string>();
    const result: ClearingProposal[] = [];
    for (const wallet of [...neighbors.keys()].sort(compare)) {
      if (visited.has(wallet)) continue;
      const members = reachable(wallet, neighbors);
      for (const member of members) visited.add(member);
      const edges = book.filter(obligation => members.has(obligation.debtor)).sort((a, b) => compare(a.id, b.id));
      result.push(netComponent(edges, wallets));
    }
    return result;
  });
}

function netComponent(edges: readonly Obligation[], wallets: ReadonlyMap<string, Participant>): ClearingProposal {
  const reference = edges[0]!;
  if (edges.length > maxObligations) throw new Error('Component exceeds contract obligation capacity');
  const positions = new Map<Obligation['debtor'], bigint>();
  const arrows = new Map<string, string[]>();
  let gross = 0n;
  for (const { debtor, creditor, amount } of edges) {
    const atoms = parseAmount(amount);
    gross += atoms;
    positions.set(debtor, (positions.get(debtor) ?? 0n) - atoms);
    positions.set(creditor, (positions.get(creditor) ?? 0n) + atoms);
    arrows.set(debtor, [...(arrows.get(debtor) ?? []), creditor]);
  }
  if (positions.size > maxParticipants) throw new Error('Component exceeds contract participant capacity');
  const directedReach = new Map([...positions.keys()].map(wallet => [wallet, reachable(wallet, arrows)]));
  const sorted = [...positions.entries()].sort(([a], [b]) => compare(a, b));
  const debtors = sorted.filter(([, net]) => net < 0n).map(([wallet, net]) => ({ wallet, remaining: -net }));
  const creditors = sorted.filter(([, net]) => net > 0n).map(([wallet, net]) => ({ wallet, remaining: net }));
  const transfers: ClearingProposal['transfers'] = [];
  let net = 0n;
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i]!;
    const creditor = creditors[j]!;
    const amount = debtor.remaining < creditor.remaining ? debtor.remaining : creditor.remaining;
    if (amount > maxLegAmount) throw new Error('Transfer exceeds contract leg capacity');
    transfers.push({ payer: debtor.wallet, recipient: creditor.wallet, amount: serializeAmount(amount) });
    net += amount;
    debtor.remaining -= amount;
    creditor.remaining -= amount;
    if (debtor.remaining === 0n) i++;
    if (creditor.remaining === 0n) j++;
  }
  if (i !== debtors.length || j !== creditors.length) throw new Error('Unbalanced clearing positions');
  const offset = gross - net;
  return {
    asset: reference.asset, chainId: reference.chainId,
    obligationIds: edges.map(edge => edge.id),
    cycleEdgeIds: edges.filter(edge => directedReach.get(edge.creditor)?.has(edge.debtor)).map(edge => edge.id),
    positions: sorted.map(([wallet, position]) => {
      const balance = wallets.get(wallet)?.balance ?? null;
      const available = balance === null ? null : parseAmount(balance);
      return { wallet, net: position.toString(), available: balance,
        shortfall: position >= 0n ? '0' : available === null ? null : serializeAmount(-position > available ? -position - available : 0n) };
    }),
    transfers, gross: serializeAmount(gross), net: serializeAmount(net), offset: serializeAmount(offset),
    reductionBps: Number(offset * 10000n / gross),
  };
}
