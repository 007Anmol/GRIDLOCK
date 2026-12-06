import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { createPublicClient, createTestClient, createWalletClient, erc20Abi, hashTypedData, http, keccak256, parseAbi, parseEventLogs, toHex } from 'viem';
import type { Abi, Address, Hash, Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { foundry } from 'viem/chains';
import { dashboardSchema, parseAmount } from '@gridlock/shared';
import type { Dashboard, Participant, Obligation } from '@gridlock/shared';
import {
  approvalSinkAbi, attestationTypedData, clearingDomain, clearingHouseAbi, makeBatchTerms,
  obligationTypedData, settlementOperationHash,
} from '@gridlock/contracts-sdk';
import type { ObligationTerms, SettlementAttestation } from '@gridlock/contracts-sdk';
import { calculateClearing } from '../../apps/api/src/engine/netting.js';
import { localEvidence } from '../../apps/api/src/modules/dashboard.js';

const tokenAbi = [...erc20Abi, ...parseAbi(['function mint(address to, uint256 amount)'])] as const;
const address = (value: Address) => value.toLowerCase() as Address;

async function localPort() {
  const socket = createServer();
  return new Promise<number>((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const bound = socket.address();
      if (!bound || typeof bound === 'string') return socket.close(() => reject(new Error('No loopback port')));
      socket.close(error => error ? reject(error) : resolve(bound.port));
    });
  });
}

async function run() {
  const port = await localPort();
  const anvil = spawn('anvil', ['--host', '127.0.0.1', '--port', String(port), '--silent'], { stdio: 'ignore', windowsHide: true });
  let failedStart = false;
  anvil.once('error', () => { failedStart = true; });
  const transport = http('http://127.0.0.1:' + port, { timeout: 2500, retryCount: 0 });
  const client = createPublicClient({ chain: foundry, transport });
  const test = createTestClient({ chain: foundry, mode: 'anvil', transport });
  try {
    let started = false;
    for (let attempt = 0; attempt < 30 && !failedStart && anvil.exitCode === null; attempt++) {
      try { if (await client.getChainId() === foundry.id) { started = true; break; } }
      catch { await sleep(150); }
    }
    if (!started) throw new Error('Anvil did not start on the dedicated loopback port');
    const [admin, governor, relay, research, data, compute] = Array.from({ length: 6 }, () => privateKeyToAccount(generatePrivateKey())) as [
      ReturnType<typeof privateKeyToAccount>, ReturnType<typeof privateKeyToAccount>, ReturnType<typeof privateKeyToAccount>,
      ReturnType<typeof privateKeyToAccount>, ReturnType<typeof privateKeyToAccount>, ReturnType<typeof privateKeyToAccount>,
    ];
    const wallets = [admin, governor, research];
    for (const wallet of wallets) await test.setBalance({ address: wallet.address, value: 100n * 10n ** 18n });
    const walletFor = (account: typeof admin) => createWalletClient({ account, chain: foundry, transport });
    const executor = walletFor(admin);
    const source = walletFor(governor);
    const payer = walletFor(research);
    const receipt = async (hash: Hash, expected: 'success' | 'reverted' = 'success') => {
      const result = await client.waitForTransactionReceipt({ hash, timeout: 10000 });
      if (result.status !== expected) throw new Error('Unexpected local receipt ' + result.status + ': ' + hash);
      return result;
    };
    const deploy = async (name: string, args: readonly unknown[]) => {
      const file = new URL('../../contracts/out/' + name + '.sol/' + name + '.json', import.meta.url);
      const artifact = JSON.parse(await readFile(file, 'utf8')) as { abi: Abi; bytecode: { object: Hex } };
      const result = await receipt(await executor.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object, args }));
      if (!result.contractAddress) throw new Error('Deployment receipt missing address');
      return result.contractAddress;
    };
    const asset = await deploy('DemoAsset', [admin.address]);
    const sink = await deploy('ApprovalSink', [governor.address, BigInt(foundry.id), asset]);
    const clearingHouse = await deploy('ClearingHouse', [
      asset, BigInt(foundry.id), governor.address, sink, relay.address, admin.address, admin.address,
    ]);
    const readBalance = (wallet: Address) => client.readContract({ address: asset, abi: tokenAbi, functionName: 'balanceOf', args: [wallet] });
    const domain = clearingDomain(foundry.id, clearingHouse);
    await receipt(await executor.writeContract({ address: sink, abi: approvalSinkAbi, functionName: 'bindDestination', args: [clearingHouse] }));
    const actors = [research, data, compute];
    const participants: Participant[] = [];
    for (let i = 0; i < actors.length; i++) {
      const actor = actors[i]!;
      const opening = [2n, 3n, 1n][i]!;
      await receipt(await executor.writeContract({ address: asset, abi: tokenAbi, functionName: 'mint', args: [actor.address, opening] }));
      const label = ['Research', 'Data', 'Compute'][i]!;
      participants.push({ id: keccak256(toHex(label)), wallet: address(actor.address), label, ensName: null, balance: (await readBalance(actor.address)).toString() });
    }
    const now = (await client.getBlock()).timestamp;
    const obligations: Obligation[] = [];
    const events: Dashboard['events'] = [];
    for (let i = 0; i < actors.length; i++) {
      const next = (i + 1) % actors.length;
      const debtor = participants[i]!;
      const creditor = participants[next]!;
      const amount = [100n, 90n, 80n][i]!;
      const terms: ObligationTerms = {
        debtorId: debtor.id, creditorId: creditor.id, debtor: debtor.wallet, creditor: creditor.wallet,
        asset, amount, createdAt: now, dueAt: now, validUntil: now + 3600n, nonce: 1n, nettingConsent: true,
      };
      const typedData = obligationTypedData(domain, terms);
      const id = hashTypedData(typedData);
      if (id !== await client.readContract({ address: clearingHouse, abi: clearingHouseAbi, functionName: 'obligationHash', args: [terms] })) {
        throw new Error('Solidity and TypeScript obligation hashes diverge');
      }
      const debtorSig = await actors[i]!.signTypedData(typedData);
      const creditorSig = await actors[next]!.signTypedData(typedData);
      const transaction = await executor.writeContract({
        address: clearingHouse, abi: clearingHouseAbi, functionName: 'registerObligation', args: [terms, debtorSig, creditorSig],
      });
      await receipt(transaction);
      obligations.push({
        id, debtorId: debtor.id, creditorId: creditor.id, debtor: debtor.wallet, creditor: creditor.wallet, asset: address(asset),
        chainId: foundry.id, amount: amount.toString(), createdAt: Number(now), dueAt: Number(now), validUntil: Number(now + 3600n),
        nettingConsent: true, state: 'ACTIVE',
      });
      events.push({ stage: 'REGISTERED', message: `${debtor.label} → ${creditor.label}: ${amount} demo atoms, signed by both wallets`, transaction });
    }
    const proposals = calculateClearing(obligations, participants, Number(now));
    const proposal = proposals[0];
    if (!proposal || proposals.length !== 1 || proposal.gross !== '270' || proposal.net !== '20'
      || proposal.positions.find(position => position.wallet === participants[0]?.wallet)?.shortfall !== '18') {
      throw new Error('Reference clearing calculation failed');
    }
    events.push({ stage: 'CLEARED', message: '270 gross, 20 net and 18 demo atoms required before settlement.', transaction: null });
    const transfers = proposal.transfers.map(transfer => ({ ...transfer, amount: parseAmount(transfer.amount) }));
    const batch = makeBatchTerms(keccak256(toHex(clearingHouse)), asset, proposal.obligationIds, transfers, now + 900n);
    const operationHash = settlementOperationHash(domain, batch);
    if (operationHash !== await client.readContract({ address: clearingHouse, abi: clearingHouseAbi, functionName: 'batchHash', args: [batch] })) {
      throw new Error('Solidity and TypeScript batch hashes diverge');
    }
    const approvalArgs = [1, operationHash, BigInt(foundry.id), clearingHouse, 1n, batch.expiresAt] as const;
    const rejection = await executor.writeContract({ address: sink, abi: approvalSinkAbi, functionName: 'approve', args: approvalArgs, gas: 150000n });
    await receipt(rejection, 'reverted');
    events.push({ stage: 'REJECTED', message: 'Approval from an unauthorized local wallet reverted on Anvil.', transaction: rejection });
    const approval = await source.writeContract({ address: sink, abi: approvalSinkAbi, functionName: 'approve', args: approvalArgs });
    const approved = await receipt(approval);
    const [log] = parseEventLogs({ abi: approvalSinkAbi, eventName: 'OperationApproved', logs: approved.logs });
    if (!log || address(log.address) !== address(sink) || log.args.operationHash !== operationHash) throw new Error('Missing exact approval event');
    events.push({ stage: 'AUTHORIZED', message: 'Local approval fixture authorized the exact batch digest.', transaction: approval });
    const attestation: SettlementAttestation = {
      operationHash, sourceChainId: BigInt(foundry.id), sourceAccount: governor.address, sourceSink: sink,
      sourceTxHash: approval, sourceLogIndex: log.logIndex, nonce: 1n, expiresAt: batch.expiresAt,
    };
    const typedAttestation = attestationTypedData(domain, attestation);
    if (hashTypedData(typedAttestation) !== await client.readContract({
      address: clearingHouse, abi: clearingHouseAbi, functionName: 'attestationHash', args: [attestation],
    })) throw new Error('Solidity and TypeScript attestation hashes diverge');
    const reserve = await executor.writeContract({
      address: clearingHouse, abi: clearingHouseAbi, functionName: 'reserveBatch',
      args: [batch, proposal.obligationIds, transfers, attestation, await relay.signTypedData(typedAttestation)],
    });
    await receipt(reserve);
    events.push({ stage: 'RESERVED', message: 'The clearing contract reserved each obligation for this batch.', transaction: reserve });
    const unfunded = await executor.writeContract({
      address: clearingHouse, abi: clearingHouseAbi, functionName: 'executeBatch',
      args: [batch, proposal.obligationIds, transfers], gas: 1000000n,
    });
    await receipt(unfunded, 'reverted');
    events.push({ stage: 'FUNDING_REQUIRED', message: 'The underfunded settlement reverted with no transfer or discharge.', transaction: unfunded });
    const funding = await executor.writeContract({ address: asset, abi: tokenAbi, functionName: 'mint', args: [research.address, 18n] });
    await receipt(funding);
    await receipt(await payer.writeContract({ address: asset, abi: tokenAbi, functionName: 'approve', args: [clearingHouse, 20n] }));
    events.push({ stage: 'FUNDED', message: 'Anvil demo credit mint supplied 18 atoms. This is a simulated funding source.', transaction: funding });
    const settlement = await executor.writeContract({
      address: clearingHouse, abi: clearingHouseAbi, functionName: 'executeBatch', args: [batch, proposal.obligationIds, transfers],
    });
    const settled = await receipt(settlement);
    const discharge = parseEventLogs({ abi: clearingHouseAbi, eventName: 'ObligationDischarged', logs: settled.logs });
    if (discharge.length !== obligations.length) throw new Error('Incomplete discharge receipts');
    for (const obligation of obligations) {
      const record = await client.readContract({ address: clearingHouse, abi: clearingHouseAbi, functionName: 'getObligation', args: [obligation.id] });
      if (record.state !== 3 || record.batchId !== batch.batchId) throw new Error('Obligation is not settled');
      obligation.state = 'SETTLED';
    }
    const closing = await Promise.all(participants.map(async participant => ({ ...participant, balance: (await readBalance(participant.wallet)).toString() })));
    if (closing.map(actor => actor.balance).join('/') !== '0/13/11' || await readBalance(clearingHouse) !== 0n) throw new Error('Wrong settlement balances');
    events.push({ stage: 'SETTLED', message: 'Confirmed two net transfers and the atomic discharge of all three obligations.', transaction: settlement });
    const snapshot = dashboardSchema.parse({
      mode: 'LOCAL_CHAIN', asOf: new Date().toISOString(), participants: closing, obligations, proposals, events,
      deployment: { chainId: foundry.id, clearingHouse, approvalSink: sink },
    });
    await mkdir(new URL('.', localEvidence), { recursive: true });
    const pendingEvidence = new URL('settlement.pending.json', localEvidence);
    await writeFile(pendingEvidence, JSON.stringify(snapshot, null, 2));
    await rename(pendingEvidence, localEvidence);
    console.log('Verified on Anvil: 270 gross, 20 net, gap 18; closing balances 0/13/11.');
    console.log('Local settlement receipt:', settlement);
  } finally {
    if (!failedStart && anvil.exitCode === null) anvil.kill();
  }
}

await run();
