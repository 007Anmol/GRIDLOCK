import { setTimeout as sleep } from 'node:timers/promises';
import { Client, PrivateKey, TopicMessageSubmitTransaction } from '@hiero-ledger/sdk';
import { HederaAgentAPI } from '@hashgraph/hedera-agent-kit';
import { z } from 'zod';
import { loadConfig } from '../../apps/api/src/config.js';
import { createHederaClient, discoverV1Candidates, hederaAccountSchema, mirrorRead, QuoteUnavailable, v1DirectQuote } from '../../apps/api/src/integrations/hedera/probe.js';
import { checkOption, report, rpcCategory } from './results.js';
import type { Result } from './results.js';

const config = loadConfig();
const usePublic = process.argv.includes('--public-rpc');
const rpc = config.HEDERA_RPC_URL ?? (usePublic ? 'https://testnet.hashio.io/api' : undefined);
const mirror = config.HEDERA_MIRROR_URL ?? (usePublic ? 'https://testnet.mirrornode.hedera.com' : undefined);
const check = checkOption('read');
if (!['read', 'balance', 'hcs', 'defi-quote'].includes(check)) throw new Error('Unknown Hedera --check');
const results: Result[] = [];
const append = (component: string, status: Result['status'], details: string, nextAction?: string) => results.push({ component, status, details, nextAction });

async function accountBalance() {
  const account = config.HEDERA_OPERATOR_ID;
  if (!account || !mirror) return append('HED-02', 'BLOCKED', 'Set HEDERA_OPERATOR_ID and HEDERA_MIRROR_URL');
  try {
    const observed = hederaAccountSchema.parse(await mirrorRead(mirror, '/api/v1/accounts/' + account));
    if (observed.account !== account) throw new Error('Unexpected account');
    append('HED-02', 'PASS', JSON.stringify(observed));
  } catch (error) { append('HED-02', 'FAIL', rpcCategory(error), 'Check the Testnet account and Mirror Node'); }
}

async function quote() {
  const output = config.HEDERA_SETTLEMENT_ASSET_ADDRESS;
  if (!rpc || (!output && !process.argv.includes('--discover-pairs'))) return append('HED-05', 'BLOCKED', 'Set HEDERA_RPC_URL and a verified candidate token, or opt in to --discover-pairs');
  try {
    const client = createHederaClient(rpc);
    if (await client.getChainId() !== 296) throw new Error('RPC chain mismatch');
    const assets = output ? [output] : await discoverV1Candidates(client);
    for (const asset of assets) {
      try {
        const observed = await v1DirectQuote(client, asset, BigInt(config.HEDERA_DEFI_QUOTE_INPUT ?? '10000000'));
        return append('HED-05', 'PASS', JSON.stringify(observed, (_, value: unknown) => typeof value === 'bigint' ? value.toString() : value));
      } catch (error) {
        if (output) throw error;
      }
    }
    throw new QuoteUnavailable('No usable WHBAR quote among the sampled V1 factory pools');
  } catch (error) {
    append('HED-05', 'FAIL', error instanceof QuoteUnavailable ? error.message : rpcCategory(error),
      'Verify both assets, pair liquidity and the published V1 deployment');
  }
}

async function hcs() {
  const { HEDERA_OPERATOR_ID: operator, HEDERA_OPERATOR_PRIVATE_KEY: privateKey,
    HEDERA_HCS_TOPIC_ID: topic, HEDERA_HCS_SUBMIT_KEY: submitKey } = config;
  if (!operator || !privateKey || !topic || !mirror || config.GRIDLOCK_MODE !== 'testnet' || !process.argv.includes('--write-dev')) {
    return append('HED-03', 'BLOCKED', 'Testnet mode, an authorized funded signer, an existing topic, Mirror Node and --write-dev are required');
  }
  const key = config.HEDERA_OPERATOR_KEY_TYPE === 'ECDSA' ? PrivateKey.fromStringECDSA(privateKey) : PrivateKey.fromStringED25519(privateKey);
  const client = Client.forTestnet().setOperator(operator, key).setRequestTimeout(15000).setMaxAttempts(1);
  const message = JSON.stringify({ application: 'GRIDLOCK', event: 'HEDERA_INTEGRATION_SMOKE_TEST', environment: 'testnet' });
  try {
    const transaction = new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(message).freezeWith(client);
    const signed = submitKey ? await transaction.sign(PrivateKey.fromStringDer(submitKey.replace(/^0x/, ''))) : transaction;
    const id = signed.transactionId;
    if (!id) throw new Error('Missing transaction ID');
    console.log('Prepared HCS transaction (reconcile before retry):', id.toString());
    const sent = await signed.execute(client);
    const receipt = await sent.getReceipt(client);
    const sequence = receipt.topicSequenceNumber;
    if (receipt.status.toString() !== 'SUCCESS' || !sequence) throw new Error('No successful HCS receipt');
    const path = '/api/v1/topics/' + topic + '/messages/' + sequence.toString();
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const observed = z.object({ message: z.string() }).parse(await mirrorRead(mirror, path));
        if (Buffer.from(observed.message, 'base64').toString('utf8') !== message) throw new Error('Unexpected HCS message');
        return append('HED-03', 'PASS', `Topic ${topic}, sequence ${sequence}, transaction ${id.toString()}`);
      } catch { await sleep(1500); }
    }
    append('HED-03', 'FAIL', `Confirmed transaction ${id.toString()}, sequence ${sequence}, Mirror Node publication not observed`, 'Reconcile the same topic and sequence without resubmitting');
  } finally { client.close(); }
}

if (check === 'hcs') {
  try { await hcs(); } catch (error) { append('HED-03', 'FAIL', rpcCategory(error), 'Reconcile any printed transaction ID before retrying'); }
}
if (check === 'read') {
  append('Hedera SDKs', typeof HederaAgentAPI === 'function' && typeof Client.forTestnet === 'function' ? 'PASS' : 'FAIL',
    'Imported Agent Kit and Hiero SDK under the project runtime; no account write or agent tool was invoked');
  if (!rpc || !mirror) append('HED-01', 'BLOCKED', 'Set HEDERA_RPC_URL and HEDERA_MIRROR_URL or use --public-rpc');
  else {
    const [chain, mirrorStatus] = await Promise.allSettled([
      createHederaClient(rpc).getChainId(),
      mirrorRead(mirror, '/api/v1/blocks?limit=1').then(value => z.object({ blocks: z.array(z.unknown()).min(1) }).parse(value)),
    ]);
    const connected = chain.status === 'fulfilled' && chain.value === 296 && mirrorStatus.status === 'fulfilled';
    append('HED-01', connected ? 'PASS' : 'FAIL',
      `RPC ${chain.status === 'fulfilled' ? chain.value : rpcCategory(chain.reason)}; Mirror Node ${mirrorStatus.status === 'fulfilled' ? 'returned a block' : rpcCategory(mirrorStatus.reason)}`);
  }
}
if (check === 'read' || check === 'balance') await accountBalance();
if (check === 'read' || check === 'defi-quote') await quote();
if (check === 'read') {
  append('HED-03', 'BLOCKED', 'HCS write requires an explicitly authorized development account and topic');
  append('HED-04', 'BLOCKED', 'Public contract deployment requires a dedicated funded EVM signer');
  append('HED-06', 'BLOCKED', 'Real swap requires a verified route, authorized funded treasury wallet and approval of testnet writes');
}
report(results);
