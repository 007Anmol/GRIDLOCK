import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { dashboardSchema } from '@gridlock/shared';
import type { Dashboard, Participant, Obligation } from '@gridlock/shared';
import { calculateClearing } from '../engine/netting.js';

export const localEvidence = new URL('../../../../.gridlock/demo/settlement.json', import.meta.url);
const fixtureTime = 1_000;
const fixtureAddress = (number: number) => ('0x' + number.toString(16).padStart(40, '0')) as `0x${string}`;
const fixtureHash = (number: number) => ('0x' + number.toString(16).padStart(64, '0')) as `0x${string}`;

export function referenceDashboard(): Dashboard {
  const participants: Participant[] = ['Research', 'Data', 'Compute'].map((label, index) => ({
    id: fixtureHash(index + 1), wallet: fixtureAddress(index + 1), label,
    ensName: null, balance: ['2', '3', '1'][index]!,
  }));
  const obligations: Obligation[] = ['100', '90', '80'].map((amount, index) => {
    const debtor = participants[index]!;
    const creditor = participants[(index + 1) % participants.length]!;
    return {
      id: fixtureHash(100 + index), debtor: debtor.wallet, creditor: creditor.wallet,
      debtorId: debtor.id, creditorId: creditor.id, amount, asset: fixtureAddress(10), chainId: 31337,
      createdAt: fixtureTime, dueAt: fixtureTime, validUntil: fixtureTime + 3600, nettingConsent: true, state: 'ACTIVE',
    };
  });
  return {
    mode: 'FIXTURE', asOf: new Date().toISOString(), participants, obligations, deployment: null,
    proposals: calculateClearing(obligations, participants, fixtureTime), events: [],
  };
}

export async function readDashboard(mode: 'local' | 'testnet', database?: Pool): Promise<Dashboard> {
  if (mode === 'local') {
    try {
      const evidence = dashboardSchema.parse(JSON.parse(await readFile(localEvidence, 'utf8')));
      if (evidence.mode !== 'LOCAL_CHAIN') throw new Error('Wrong provenance');
      return evidence;
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return referenceDashboard();
      throw error;
    }
  }
  if (database) {
    const result = await database.query<{ snapshot: unknown }>(
      'SELECT snapshot FROM gridlock.dashboard_snapshots WHERE network = $1 ORDER BY observed_at DESC LIMIT 1', [296],
    );
    if (result.rows[0]) {
      const snapshot = dashboardSchema.parse(result.rows[0].snapshot);
      if (snapshot.mode !== 'TESTNET') throw new Error('Wrong provenance');
      return snapshot;
    }
  }
  return { mode: 'TESTNET', asOf: new Date().toISOString(), participants: [], obligations: [], proposals: [], events: [], deployment: null };
}
