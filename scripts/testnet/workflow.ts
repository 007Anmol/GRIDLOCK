import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { addressSchema, clearingDomainFields, dashboardSchema, hashSchema, participantSchema, positiveLegSchema, registrationSchema, uint64Schema as uint64 } from '@gridlock/shared';
import type { Dashboard, Obligation, Participant } from '@gridlock/shared';
import {
  approvalSinkAbi, attestationTypedData, clearingDomain, clearingHouseAbi, makeBatchTerms,
  obligationTypedData, settlementOperationHash,
} from '@gridlock/contracts-sdk';
import type { ObligationTerms, SettlementAttestation } from '@gridlock/contracts-sdk';
import { encodeFunctionData, erc20Abi, hashTypedData, isAddressEqual, keccak256, parseAbi, parseEventLogs, verifyTypedData } from 'viem';
import type { Address, Hash } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { namehash, normalize } from 'viem/ens';
import { z } from 'zod';
import { loadConfig } from '../../apps/api/src/config.js';
import { createDatabase } from '../../apps/api/src/db.js';
import { calculateClearing } from '../../apps/api/src/engine/netting.js';
import { verifyGovernedApproval } from '../../apps/api/src/integrations/bloxchain/approval.js';
import { createBloxchainProbe } from '../../apps/api/src/integrations/bloxchain/probe.js';
import { createEnsClient, discoverEns, officialResolver } from '../../apps/api/src/integrations/ens/probe.js';
import { createHederaClient, testnetRouter, testnetWhbar, v1DirectQuote } from '../../apps/api/src/integrations/hedera/probe.js';
import { chooseFunding } from '../../apps/api/src/integrations/llm/gemini.js';
import { createTransactionRunner } from '../../apps/api/src/runtime/transactions.js';
import { rpcCategory } from './results.js';

const timeSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const namesSchema = z.record(hashSchema, z.string().min(1).max(255));
const swapSchema = z.strictObject({
  debtor: addressSchema, input: positiveLegSchema, minimumOutput: positiveLegSchema, nonce: uint64, expiresAt: timeSchema,
});
const batchInput = z.strictObject({
  ids: z.array(hashSchema).min(1).max(12), names: namesSchema.default({}),
  batchId: hashSchema.optional(), nonce: uint64, expiresAt: timeSchema, quoteInput: positiveLegSchema.optional(),
  swap: swapSchema.optional(), swapApproval: hashSchema.optional(), settlementApproval: hashSchema.optional(), governanceRejection: hashSchema.optional(),
});
const swapAbi = parseAbi([
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
]);
const swapTypes = {
  Swap: [
    { name: 'batchId', type: 'bytes32' }, { name: 'reserveWallet', type: 'address' },
    { name: 'router', type: 'address' }, { name: 'assetIn', type: 'address' }, { name: 'assetOut', type: 'address' },
    { name: 'routeHash', type: 'bytes32' }, { name: 'amountIn', type: 'uint96' }, { name: 'minOut', type: 'uint96' },
    { name: 'recipient', type: 'address' }, { name: 'nonce', type: 'uint64' }, { name: 'expiresAt', type: 'uint64' },
  ],
} as const;
const lower = (value: Address) => value.toLowerCase() as Address;
const json = (value: unknown) => JSON.stringify(value, (_, entry: unknown) => typeof entry === 'bigint' ? entry.toString() : entry, 2);

function swapCall(batchId: Hash, asset: Address, swap: z.output<typeof swapSchema>) {
  const amount = BigInt(swap.input);
  const minimum = BigInt(swap.minimumOutput);
  const expiry = BigInt(swap.expiresAt);
  const data = encodeFunctionData({
    abi: swapAbi, functionName: 'swapExactTokensForTokens', args: [amount, minimum, [testnetWhbar, asset], swap.debtor, expiry],
  });
  const operation = hashTypedData({
    domain: { name: 'GRIDLOCK Treasury', version: '1', chainId: 296, verifyingContract: testnetRouter },
    types: swapTypes, primaryType: 'Swap',
    message: { batchId, reserveWallet: swap.debtor, router: testnetRouter, assetIn: testnetWhbar, assetOut: asset,
      routeHash: keccak256(data), amountIn: amount, minOut: minimum, recipient: swap.debtor, nonce: BigInt(swap.nonce), expiresAt: expiry },
  });
  return { data, operation, amount, minimum, expiry };
}

async function run() {
  const [, , command, file] = process.argv;
  const modes = ['draft', 'register', 'plan', 'execute'];
  if (!command || !file || !modes.includes(command)) throw new Error('Usage: workflow <draft|register|plan|execute> <input.json> [--write-testnet]');
  const input: unknown = JSON.parse(await readFile(file, 'utf8'));
  const config = loadConfig();
  const {
    HEDERA_RPC_URL: rpc, GRIDLOCK_CLEARING_HOUSE: house, GRIDLOCK_APPROVAL_SINK: sink,
    HEDERA_SETTLEMENT_ASSET_ADDRESS: asset, BLOXCHAIN_ACCOUNT_ADDRESS: account, BLOXCHAIN_RPC_URL: sourceRpc,
  } = config;
  if (config.GRIDLOCK_MODE !== 'testnet' || !rpc || !house || !sink || !asset || !account || !sourceRpc) {
    throw new Error('Configure Hedera testnet RPC, settlement asset, ClearingHouse, ApprovalSink and Sepolia Bloxchain account/RPC');
  }
  const client = createHederaClient(rpc);
  const source = createBloxchainProbe(sourceRpc).client;
  if (await client.getChainId() !== 296 || await source.getChainId() !== 11155111) throw new Error('Unexpected networks');
  const [chainAsset, sourceChain, chainAccount, chainSink, actualTarget] = await Promise.all([
    client.readContract({ address: house, abi: clearingHouseAbi, functionName: 'asset' }),
    client.readContract({ address: house, abi: clearingHouseAbi, functionName: 'sourceChainId' }),
    client.readContract({ address: house, abi: clearingHouseAbi, functionName: 'sourceAccount' }),
    client.readContract({ address: house, abi: clearingHouseAbi, functionName: 'sourceSink' }),
    source.readContract({ address: sink, abi: approvalSinkAbi, functionName: 'clearingHouse' }),
  ]);
  if (!isAddressEqual(chainAsset, asset) || sourceChain !== 11155111n
    || !isAddressEqual(chainAccount, account) || !isAddressEqual(chainSink, sink) || !isAddressEqual(actualTarget, house)) {
    throw new Error('Configured and deployed chain bindings differ');
  }
  const domain = clearingDomain(296, house);
  const balance = (wallet: Address, token = asset) => client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [wallet] });
  const allowance = (wallet: Address, spender: Address, token = asset) => client.readContract({
    address: token, abi: erc20Abi, functionName: 'allowance', args: [wallet, spender],
  });
  const assignWallet = async (name: string, wallet: Address) => {
    if (!config.ENS_RPC_URL || !config.ENS_PARENT_NAME) throw new Error('Configure the authorized ENS namespace and Sepolia RPC');
    const normalized = normalize(name);
    const parent = normalize(config.ENS_PARENT_NAME);
    if (!normalized.endsWith('.' + parent)) throw new Error('Participant name is outside the configured namespace');
    const ens = createEnsClient(config.ENS_RPC_URL);
    if (await ens.getChainId() !== 11155111) throw new Error('Unexpected ENS network');
    const block = (await ens.getBlock({ blockTag: 'safe' })).number;
    const entry = await discoverEns(ens, normalized, config.ENS_RESOLVER_ADDRESS ?? officialResolver, block);
    const resolved = entry.settlementAddress ?? entry.address;
    if (!entry.resolver || !resolved || !isAddressEqual(resolved, wallet)
      || (entry.settlementChain !== null && entry.settlementChain !== '296')) {
      throw new Error('Participant has no matching Hedera settlement wallet in ENS');
    }
    return namehash(normalized);
  };
  if (command === 'draft' || command === 'register') {
    const draft = registrationSchema.parse(input);
    const [debtorId, creditorId] = await Promise.all([
      assignWallet(draft.debtorName, draft.debtor), assignWallet(draft.creditorName, draft.creditor),
    ]);
    const terms: ObligationTerms = {
      debtorId, creditorId, debtor: draft.debtor, creditor: draft.creditor, asset, amount: BigInt(draft.amount),
      createdAt: BigInt(draft.createdAt), dueAt: BigInt(draft.dueAt), validUntil: BigInt(draft.validUntil),
      nonce: BigInt(draft.nonce), nettingConsent: draft.nettingConsent,
    };
    const typed = obligationTypedData(domain, terms);
    const id = hashTypedData(typed);
    if (command === 'draft') {
      console.log(json({ id, registration: draft, typedData: { ...typed, types: { EIP712Domain: clearingDomainFields, ...typed.types } } }));
      return;
    }
    const { debtorSignature, creditorSignature } = draft;
    if (!debtorSignature || !creditorSignature || !await verifyTypedData({ ...typed, address: draft.debtor, signature: debtorSignature })
      || !await verifyTypedData({ ...typed, address: draft.creditor, signature: creditorSignature })) {
      throw new Error('Both exact wallet signatures are required');
    }
    await withExecutor(async (_pool, runner) => {
      const receipt = await runner('register:' + id, house, encodeFunctionData({
        abi: clearingHouseAbi, functionName: 'registerObligation', args: [terms, debtorSignature, creditorSignature],
      }));
      console.log(json({ id, registration: receipt.transactionHash }));
    });
    return;
  }

  const parameters = batchInput.parse(input);
  const id = parameters.batchId ?? `0x${randomBytes(32).toString('hex')}` as Hash;
  const timestamp = (await client.getBlock()).timestamp;
  if (BigInt(parameters.expiresAt) <= timestamp || BigInt(parameters.expiresAt) > timestamp + 3600n) {
    throw new Error('Settlement expiry must be within the next hour');
  }
  const records = await Promise.all(parameters.ids.map(obligationId =>
    client.readContract({ address: house, abi: clearingHouseAbi, functionName: 'getObligation', args: [obligationId] })));
  const walletIds = new Map<Address, Hash>();
  const obligations: Obligation[] = records.map((record, index) => {
    if (record.state !== 1 && !(record.state === 2 && record.batchId === id)) throw new Error('Obligation unavailable');
    const term = record.terms;
    walletIds.set(lower(term.debtor), term.debtorId);
    walletIds.set(lower(term.creditor), term.creditorId);
    return {
      id: parameters.ids[index]!, debtor: lower(term.debtor), creditor: lower(term.creditor), debtorId: term.debtorId,
      creditorId: term.creditorId, asset: lower(term.asset), amount: term.amount.toString(), chainId: 296,
      createdAt: Number(term.createdAt), dueAt: Number(term.dueAt), validUntil: Number(term.validUntil),
      nettingConsent: term.nettingConsent, state: 'ACTIVE',
    };
  });
  const participants: Participant[] = await Promise.all([...walletIds].map(async ([wallet, agentId]) => {
    const name = parameters.names[agentId];
    // Publication distinguishes current ENS records from immutable historical payment addresses.
    const verified = name && await assignWallet(name, wallet).then(idFromEns => idFromEns === agentId).catch(() => false);
    return participantSchema.parse({
      id: agentId, wallet, label: verified && name ? name : wallet.slice(0, 10),
      ensName: verified ? name : null, balance: (await balance(wallet)).toString(),
    });
  }));
  const proposals = calculateClearing(obligations, participants, Number(timestamp));
  const proposal = proposals[0];
  if (!proposal || proposals.length !== 1 || proposal.obligationIds.length !== parameters.ids.length) {
    throw new Error('Batch must be one connected component of eligible obligations');
  }
  const transfers = proposal.transfers.map(leg => ({ ...leg, amount: BigInt(leg.amount) }));
  const batch = makeBatchTerms(id, asset, proposal.obligationIds, transfers, BigInt(parameters.expiresAt));
  const operationHash = settlementOperationHash(domain, batch);
  const deficits = proposal.positions.filter(position => BigInt(position.shortfall ?? '0') > 0n);
  const nonce = BigInt(parameters.nonce);
  const approvalCall = (scope: 1 | 2, operation: Hash, target: Address, approvalNonce: bigint, expiry: bigint) => ({
    to: sink, value: '0',
    data: encodeFunctionData({ abi: approvalSinkAbi, functionName: 'approve', args: [scope, operation, 296n, target, approvalNonce, expiry] }),
  });

  if (command === 'plan') {
    let quote = null;
    const [deficit] = deficits;
    const input = BigInt(parameters.quoteInput ?? '0');
    if (deficits.length === 1 && input > 0n && input <= BigInt(config.GRIDLOCK_MAX_WHBAR_ATOMS ?? '0')) {
      const observed = await v1DirectQuote(client, asset, input);
      const minimum = observed.output * 9950n / 10000n;
      if (minimum >= BigInt(deficit!.shortfall!)) quote = { input: input.toString(), minimumOutput: minimum.toString() };
    }
    const model = config.GEMINI_API_KEY && config.GEMINI_MODEL
      ? await chooseFunding({ key: config.GEMINI_API_KEY, model: config.GEMINI_MODEL }, {
        shortage: deficits.reduce((sum, position) => sum + BigInt(position.shortfall!), 0n).toString(), quote,
      }) : null;
    const swap = model?.strategy === 'CONVERT_RESERVE' && quote && deficit
      ? { ...quote, debtor: deficit.wallet, nonce: parameters.nonce, expiresAt: parameters.expiresAt } : undefined;
    const funding = swap && swapCall(id, asset, swap);
    if (process.argv.includes('--publish-plan')) {
      if (!config.DATABASE_URL) throw new Error('A development database is required to publish a proposal');
      const pool = createDatabase(config.DATABASE_URL);
      try {
        const snapshot = dashboardSchema.parse({
          mode: 'TESTNET', asOf: new Date().toISOString(), participants, obligations, proposals,
          events: [{ stage: 'CLEARED', message: model ? 'Clearing engine verified the batch. Gemini selected ' + model.strategy + '.' : 'Clearing engine verified the batch.', transaction: null }],
          deployment: { chainId: 296, clearingHouse: house, approvalSink: sink },
        });
        await pool.query('INSERT INTO gridlock.dashboard_snapshots(network, observed_at, snapshot) VALUES (296, $1, $2)', [snapshot.asOf, snapshot]);
      } finally { await pool.end(); }
    }
    console.log(json({
      executionInput: { ...parameters, batchId: id, swap }, proposal, model,
      settlementApprovalCall: approvalCall(1, operationHash, house, nonce, batch.expiresAt),
      swapApprovalCall: funding ? approvalCall(2, funding.operation, testnetRouter, nonce, funding.expiry) : null,
    }));
    return;
  }

  if (!parameters.batchId || !parameters.settlementApproval || !config.GRIDLOCK_ATTESTOR_PRIVATE_KEY) {
    throw new Error('Execution requires the planned batch ID, finalized approval receipt and configured relay signer');
  }
  const approval = await verifyGovernedApproval(source, {
    sink, account, transaction: parameters.settlementApproval, operationHash, target: house, scope: 1,
    nonce, expiresAt: batch.expiresAt,
  });
  if (parameters.governanceRejection) {
    const [failure, rejectedCall, acceptedCall] = await Promise.all([
      source.getTransactionReceipt({ hash: parameters.governanceRejection }),
      source.getTransaction({ hash: parameters.governanceRejection }),
      source.getTransaction({ hash: approval.transaction }),
    ]);
    if (failure.status !== 'reverted' || failure.blockNumber > approval.finalizedBlock
      || !rejectedCall.to || !acceptedCall.to || !isAddressEqual(rejectedCall.to, account)
      || !isAddressEqual(acceptedCall.to, account) || rejectedCall.input !== acceptedCall.input
      || isAddressEqual(rejectedCall.from, acceptedCall.from) || rejectedCall.blockHash !== failure.blockHash
      || !acceptedCall.blockNumber || rejectedCall.blockNumber === null
      || acceptedCall.transactionIndex === null || rejectedCall.transactionIndex === null
      || (rejectedCall.blockNumber > acceptedCall.blockNumber
        || (rejectedCall.blockNumber === acceptedCall.blockNumber && rejectedCall.transactionIndex >= acceptedCall.transactionIndex))) {
      throw new Error('The supplied rejection is not a finalized revert for the same governed call before its accepted execution');
    }
  }
  const relay = privateKeyToAccount(config.GRIDLOCK_ATTESTOR_PRIVATE_KEY);
  if (!isAddressEqual(relay.address, await client.readContract({ address: house, abi: clearingHouseAbi, functionName: 'relaySigner' }))) {
    throw new Error('Relay key does not match the active ClearingHouse signer');
  }
  const attestation: SettlementAttestation = {
    operationHash, sourceChainId: 11155111n, sourceAccount: account, sourceSink: sink,
    sourceTxHash: approval.transaction, sourceLogIndex: approval.logIndex, nonce, expiresAt: batch.expiresAt,
  };
  await withExecutor(async (pool, runner) => {
    const events: Dashboard['events'] = [
      { stage: 'AUTHORIZED', message: 'Exact batch authorization finalized on Sepolia.', transaction: approval.transaction },
    ];
    if (parameters.governanceRejection) events.unshift({
      stage: 'REJECTED', message: 'The same governed call from a different wallet reverted before the accepted authorization.',
      transaction: parameters.governanceRejection,
    });
    const initial = dashboardSchema.parse({
      mode: 'TESTNET', asOf: new Date().toISOString(), participants, obligations, proposals, events,
      deployment: { chainId: 296, clearingHouse: house, approvalSink: sink },
    });
    await pool.query('INSERT INTO gridlock.settlement_plans(batch_id, operation_hash, snapshot) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [id, operationHash, initial]);
    const stored = (await pool.query<{ operation_hash: Hash }>('SELECT operation_hash FROM gridlock.settlement_plans WHERE batch_id = $1', [id])).rows[0];
    if (stored?.operation_hash !== operationHash) throw new Error('Batch ID already commits to different terms');
    const reserve = await runner('reserve:' + id, house, encodeFunctionData({
      abi: clearingHouseAbi, functionName: 'reserveBatch',
      args: [batch, proposal.obligationIds, transfers, attestation, await relay.signTypedData(attestationTypedData(domain, attestation))],
    }));
    events.push({ stage: 'RESERVED', message: 'Obligations reserved on Hedera Testnet.', transaction: reserve.transactionHash });
    const pendingSwap = (await pool.query<{ tx_hash: Hash; state: string }>(
      'SELECT tx_hash, state FROM gridlock.transaction_intents WHERE intent_id = $1', ['swap:' + id],
    )).rows[0];
    if (pendingSwap && pendingSwap.state !== 'CONFIRMED') {
      throw new Error('Reconcile the earlier conversion before continuing: ' + pendingSwap.tx_hash);
    }
    if (pendingSwap?.state === 'CONFIRMED') {
      events.push({ stage: 'FUNDED', message: 'Previously confirmed SaucerSwap conversion.', transaction: pendingSwap.tx_hash });
    }
    if (deficits.length > 0) {
      if (pendingSwap) throw new Error('Confirmed conversion no longer covers the outstanding debit');
      const { swap, swapApproval } = parameters;
      const deficit = deficits[0]!;
      const treasuryKey = config.HEDERA_TREASURY_PRIVATE_KEY;
      if (!swap || !swapApproval || !treasuryKey || deficits.length !== 1 || swap.debtor !== deficit.wallet) {
        throw new Error('The funded settlement requires one approved treasury conversion or externally supplied funds');
      }
      const treasury = privateKeyToAccount(treasuryKey);
      const call = swapCall(id, asset, swap);
      if (!isAddressEqual(treasury.address, swap.debtor) || call.amount > BigInt(config.GRIDLOCK_MAX_WHBAR_ATOMS ?? '0')
        || call.minimum < BigInt(deficit.shortfall!)) throw new Error('Conversion violates the scoped wallet, spend cap or funding minimum');
      await verifyGovernedApproval(source, {
        sink, account, transaction: swapApproval, operationHash: call.operation, target: testnetRouter,
        scope: 2, nonce: BigInt(swap.nonce), expiresAt: call.expiry,
      });
      const observed = await v1DirectQuote(client, asset, call.amount);
      if (observed.output < call.minimum || await balance(swap.debtor, testnetWhbar) < call.amount
        || await allowance(swap.debtor, testnetRouter, testnetWhbar) !== call.amount) throw new Error('Requote, reserve balance or exact allowance rejected');
      const dryKey = config.GRIDLOCK_INTENT_ENCRYPTION_KEY!;
      const sendSwap = createTransactionRunner(pool, client, treasury, dryKey);
      const starting = await balance(swap.debtor);
      const result = await sendSwap('swap:' + id, testnetRouter, call.data);
      if (await balance(swap.debtor) < starting + call.minimum) throw new Error('Swap receipt confirmed but usable output delta was insufficient');
      events.push({ stage: 'FUNDED', message: 'Confirmed approved SaucerSwap conversion on Hedera Testnet.', transaction: result.transactionHash });
    }
    for (const position of proposal.positions) {
      if (BigInt(position.net) >= 0n) continue;
      const debit = -BigInt(position.net);
      if (await balance(position.wallet) < debit || await allowance(position.wallet, house) !== debit) {
        throw new Error('Settlement balance or exact wallet allowance is insufficient');
      }
    }
    const settlement = await runner('settle:' + id, house, encodeFunctionData({
      abi: clearingHouseAbi, functionName: 'executeBatch', args: [batch, proposal.obligationIds, transfers],
    }));
    const discharges = parseEventLogs({ abi: clearingHouseAbi, eventName: 'ObligationDischarged', logs: settlement.logs });
    if (discharges.length !== obligations.length
      || discharges.some(log => !isAddressEqual(log.address, house) || log.args.batchId !== id
        || !proposal.obligationIds.includes(log.args.id))) throw new Error('Expected discharge events were not verified');
    events.push({ stage: 'SETTLED', message: 'Confirmed the settlement and discharge on Hedera Testnet.', transaction: settlement.transactionHash });
    const closed = await Promise.all(participants.map(async participant => ({ ...participant, balance: (await balance(participant.wallet)).toString() })));
    const snapshot = dashboardSchema.parse({
      mode: 'TESTNET', asOf: new Date().toISOString(), participants: closed,
      obligations: obligations.map(obligation => ({ ...obligation, state: 'SETTLED' })), proposals, events,
      deployment: { chainId: 296, clearingHouse: house, approvalSink: sink },
    });
    await pool.query('INSERT INTO gridlock.dashboard_snapshots (network, observed_at, snapshot) VALUES (296, $1, $2)', [snapshot.asOf, snapshot]);
    console.log(json({ batchId: id, settlement: settlement.transactionHash }));
  });

  async function withExecutor(action: (
    pool: ReturnType<typeof createDatabase>, runner: ReturnType<typeof createTransactionRunner>,
  ) => Promise<void>) {
    const { DATABASE_URL: database, HEDERA_EXECUTOR_PRIVATE_KEY: key, GRIDLOCK_INTENT_ENCRYPTION_KEY: storage } = config;
    if (!process.argv.includes('--write-testnet') || !database || !key || !storage || !rpc) {
      throw new Error('Writes require --write-testnet, development DATABASE_URL, a dedicated executor, and intent encryption key');
    }
    const pool = createDatabase(database);
    try { await action(pool, createTransactionRunner(pool, client, privateKeyToAccount(key), storage)); }
    finally { await pool.end(); }
  }
}

try { await run(); }
catch (error) {
  console.error(error?.constructor === Error ? (error as Error).message : rpcCategory(error));
  process.exitCode = 1;
}
