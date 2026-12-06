import { Client, PrivateKey, TopicMessageSubmitTransaction, TransactionId, TransactionReceiptQuery } from '@hiero-ledger/sdk';
import { dashboardSchema, hashSchema } from '@gridlock/shared';
import { clearingHouseAbi } from '@gridlock/contracts-sdk';
import { isAddressEqual, parseEventLogs } from 'viem';
import { z } from 'zod';
import { loadConfig } from '../../apps/api/src/config.js';
import { createDatabase } from '../../apps/api/src/db.js';
import { createHederaClient, mirrorRead } from '../../apps/api/src/integrations/hedera/probe.js';
import { rpcCategory } from './results.js';

async function publish() {
  const hash = hashSchema.parse(process.argv[2]);
  const config = loadConfig();
  const {
    DATABASE_URL, HEDERA_OPERATOR_ID, HEDERA_OPERATOR_PRIVATE_KEY, HEDERA_OPERATOR_KEY_TYPE,
    HEDERA_HCS_TOPIC_ID, HEDERA_HCS_SUBMIT_KEY, HEDERA_MIRROR_URL, HEDERA_RPC_URL, GRIDLOCK_CLEARING_HOUSE,
  } = config;
  if (config.GRIDLOCK_MODE !== 'testnet' || !process.argv.includes('--write-testnet') || !DATABASE_URL || !HEDERA_OPERATOR_ID
    || !HEDERA_OPERATOR_PRIVATE_KEY || !HEDERA_HCS_TOPIC_ID || !HEDERA_MIRROR_URL || !HEDERA_RPC_URL || !GRIDLOCK_CLEARING_HOUSE) {
    throw new Error('Configure the development database, scoped Hedera HCS signer/topic and testnet RPC; pass --write-testnet');
  }
  const evm = createHederaClient(HEDERA_RPC_URL);
  if (await evm.getChainId() !== 296) throw new Error('Expected Hedera Testnet');
  const receipt = await evm.getTransactionReceipt({ hash });
  const settlements = parseEventLogs({
    abi: clearingHouseAbi, eventName: 'BatchSettled',
    logs: receipt.logs.filter(log => isAddressEqual(log.address, GRIDLOCK_CLEARING_HOUSE)),
  });
  if (receipt.status !== 'success' || settlements.length !== 1) throw new Error('No verified successful ClearingHouse settlement');
  const settlement = settlements[0]!.args;
  const key = HEDERA_OPERATOR_KEY_TYPE === 'ECDSA'
    ? PrivateKey.fromStringECDSA(HEDERA_OPERATOR_PRIVATE_KEY) : PrivateKey.fromStringED25519(HEDERA_OPERATOR_PRIVATE_KEY);
  const client = Client.forTestnet().setOperator(HEDERA_OPERATOR_ID, key).setMaxAttempts(1).setRequestTimeout(15000);
  const pool = createDatabase(DATABASE_URL);
  try {
    const existing = await pool.query<{ snapshot: unknown }>(
      "SELECT snapshot FROM gridlock.dashboard_snapshots WHERE network = 296 AND snapshot->'events' @> $1::jsonb ORDER BY observed_at DESC LIMIT 1",
      [JSON.stringify([{ stage: 'SETTLED', transaction: hash }])],
    );
    const snapshot = dashboardSchema.parse(existing.rows[0]?.snapshot);
    const message = JSON.stringify({
      schema: 1, application: 'GRIDLOCK', network: 296, batchId: settlement.batchId,
      operation: settlement.operationHash, settlement: hash,
    });
    const next = TransactionId.generate(HEDERA_OPERATOR_ID);
    const inserted = await pool.query(
      'INSERT INTO gridlock.settlement_audits(settlement_hash, topic, transaction_id) VALUES ($1, $2, $3) ON CONFLICT (settlement_hash) DO NOTHING',
      [hash, HEDERA_HCS_TOPIC_ID, next.toString()],
    );
    const row = (await pool.query<{ topic: string; transaction_id: string; sequence: string | null }>(
      'SELECT topic, transaction_id, sequence FROM gridlock.settlement_audits WHERE settlement_hash = $1', [hash],
    )).rows[0];
    if (!row || row.topic !== HEDERA_HCS_TOPIC_ID) throw new Error('Audit is already bound to a different topic');
    const id = TransactionId.fromString(row.transaction_id);
    console.log('HCS transaction ID:', id.toString());
    let sequence = row.sequence;
    if (inserted.rowCount === 1) {
      const tx = new TopicMessageSubmitTransaction().setTransactionId(id).setTopicId(row.topic).setMessage(message).freezeWith(client);
      const signed = HEDERA_HCS_SUBMIT_KEY
        ? await tx.sign(PrivateKey.fromStringDer(HEDERA_HCS_SUBMIT_KEY.replace(/^0x/, ''))) : tx;
      await signed.execute(client);
    }
    if (!sequence) {
      const result = await new TransactionReceiptQuery().setTransactionId(id).execute(client);
      if (result.status.toString() !== 'SUCCESS' || !result.topicSequenceNumber) {
        throw new Error('HCS receipt unresolved or unsuccessful. Reconcile the recorded transaction ID.');
      }
      sequence = result.topicSequenceNumber.toString();
      await pool.query('UPDATE gridlock.settlement_audits SET sequence = $2 WHERE settlement_hash = $1', [hash, sequence]);
    }
    const observed = z.object({ message: z.string() }).parse(await mirrorRead(
      HEDERA_MIRROR_URL, '/api/v1/topics/' + row.topic + '/messages/' + sequence,
    ));
    if (Buffer.from(observed.message, 'base64').toString('utf8') !== message) throw new Error('Mirror audit payload mismatch');
    const audited = dashboardSchema.parse({ ...snapshot, asOf: new Date().toISOString(), audit: { topic: row.topic, sequence, transactionId: id.toString() } });
    await pool.query('INSERT INTO gridlock.dashboard_snapshots(network, observed_at, snapshot) VALUES (296, $1, $2)', [audited.asOf, audited]);
    console.log('Verified HCS topic', row.topic, 'sequence', sequence);
  } finally {
    client.close();
    await pool.end();
  }
}

try { await publish(); }
catch (error) {
  console.error(error?.constructor === Error ? (error as Error).message : rpcCategory(error));
  process.exitCode = 1;
}
