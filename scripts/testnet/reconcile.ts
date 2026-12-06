import { dashboardSchema, hashSchema } from '@gridlock/shared';
import { clearingHouseAbi } from '@gridlock/contracts-sdk';
import { erc20Abi, isAddressEqual, parseEventLogs } from 'viem';
import type { Hash } from 'viem';
import { loadConfig } from '../../apps/api/src/config.js';
import { createDatabase } from '../../apps/api/src/db.js';
import { createBloxchainProbe } from '../../apps/api/src/integrations/bloxchain/probe.js';
import { createHederaClient } from '../../apps/api/src/integrations/hedera/probe.js';
import { rpcCategory } from './results.js';

async function reconcile() {
  const intent = process.argv[2];
  if (!intent || intent.length > 150) throw new Error('Supply an exact stored transaction intent ID');
  const config = loadConfig();
  if (config.GRIDLOCK_MODE !== 'testnet' || !config.DATABASE_URL) throw new Error('Configure the testnet development database');
  const pool = createDatabase(config.DATABASE_URL);
  try {
    const row = (await pool.query<{ chain_id: string; tx_hash: Hash }>(
      'SELECT chain_id, tx_hash FROM gridlock.transaction_intents WHERE intent_id = $1', [intent],
    )).rows[0];
    if (!row) throw new Error('No persisted transaction intent');
    const chain = Number(row.chain_id);
    const client = chain === 296 && config.HEDERA_RPC_URL ? createHederaClient(config.HEDERA_RPC_URL)
      : chain === 11155111 && config.BLOXCHAIN_RPC_URL ? createBloxchainProbe(config.BLOXCHAIN_RPC_URL).client : null;
    if (!client || await client.getChainId() !== chain) throw new Error('RPC network mismatch');
    const receipt = await client.getTransactionReceipt({ hash: row.tx_hash });
    const state = receipt.status === 'success' ? 'CONFIRMED' : 'REVERTED';
    await pool.query('UPDATE gridlock.transaction_intents SET state = $2, signed_tx = NULL, updated_at = now() WHERE intent_id = $1', [intent, state]);
    console.log(state, row.tx_hash);
    if (state !== 'CONFIRMED' || !intent.startsWith('settle:') || !config.GRIDLOCK_CLEARING_HOUSE) return;
    const batchId = hashSchema.parse(intent.slice('settle:'.length));
    const plan = (await pool.query<{ operation_hash: Hash; snapshot: unknown }>(
      'SELECT operation_hash, snapshot FROM gridlock.settlement_plans WHERE batch_id = $1', [batchId],
    )).rows[0];
    if (!plan) throw new Error('Settlement plan missing');
    const house = config.GRIDLOCK_CLEARING_HOUSE;
    const seed = dashboardSchema.parse(plan.snapshot);
    const [settlement] = parseEventLogs({ abi: clearingHouseAbi, eventName: 'BatchSettled', logs: receipt.logs.filter(log => isAddressEqual(log.address, house)) });
    if (!settlement || settlement.args.batchId !== batchId || settlement.args.operationHash !== plan.operation_hash) {
      throw new Error('Settlement receipt does not match the stored plan');
    }
    const asset = await client.readContract({ address: house, abi: clearingHouseAbi, functionName: 'asset' });
    const settled = await Promise.all(seed.obligations.map(async obligation => {
      const onchain = await client.readContract({ address: house, abi: clearingHouseAbi, functionName: 'getObligation', args: [obligation.id] });
      if (onchain.state !== 3 || onchain.batchId !== batchId) throw new Error('Discharge not confirmed on-chain');
      return { ...obligation, state: 'SETTLED' as const };
    }));
    const participants = await Promise.all(seed.participants.map(async participant => ({
      ...participant, balance: (await client.readContract({ address: asset, abi: erc20Abi, functionName: 'balanceOf', args: [participant.wallet] })).toString(),
    })));
    const prior = await pool.query<{ intent_id: string; tx_hash: Hash }>(
      "SELECT intent_id, tx_hash FROM gridlock.transaction_intents WHERE intent_id IN ($1, $2) AND state = 'CONFIRMED'",
      ['reserve:' + batchId, 'swap:' + batchId],
    );
    const events = [...seed.events];
    for (const item of prior.rows.sort((a, b) => a.intent_id.localeCompare(b.intent_id))) {
      events.push(item.intent_id.startsWith('reserve:')
        ? { stage: 'RESERVED', message: 'Confirmed Hedera reservation.', transaction: item.tx_hash }
        : { stage: 'FUNDED', message: 'Confirmed SaucerSwap conversion.', transaction: item.tx_hash });
    }
    events.push({ stage: 'SETTLED', message: 'Reconciled the confirmed Hedera settlement and discharge.', transaction: row.tx_hash });
    const recovered = dashboardSchema.parse({ ...seed, asOf: new Date().toISOString(), participants, obligations: settled, events });
    await pool.query('INSERT INTO gridlock.dashboard_snapshots(network, observed_at, snapshot) VALUES (296, $1, $2)',
      [recovered.asOf, recovered]);
  } finally {
    await pool.end();
  }
}

try { await reconcile(); }
catch (error) {
  console.error(error?.constructor === Error ? (error as Error).message : rpcCategory(error));
  process.exitCode = 1;
}
