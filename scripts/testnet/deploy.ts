import { readFile } from 'node:fs/promises';
import { inspectAccount } from '@bloxchain/sdk';
import { approvalSinkAbi, clearingHouseAbi } from '@gridlock/contracts-sdk';
import { encodeDeployData, encodeFunctionData, isAddressEqual, zeroAddress } from 'viem';
import type { Abi, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { loadConfig } from '../../apps/api/src/config.js';
import { createDatabase } from '../../apps/api/src/db.js';
import { createBloxchainProbe } from '../../apps/api/src/integrations/bloxchain/probe.js';
import { createHederaClient, testnetRouter } from '../../apps/api/src/integrations/hedera/probe.js';
import { createTransactionRunner } from '../../apps/api/src/runtime/transactions.js';
import { rpcCategory } from './results.js';

async function deploymentData(name: 'ApprovalSink' | 'ClearingHouse', args: readonly unknown[]) {
  const content = await readFile(new URL('../../contracts/out/' + name + '.sol/' + name + '.json', import.meta.url), 'utf8');
  const artifact = JSON.parse(content) as { abi: Abi; bytecode: { object: Hex } };
  return encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object, args });
}

async function deploy() {
  const step = process.argv[2];
  if (!step || !['sink', 'clearing', 'associate', 'bind'].includes(step)) throw new Error('Use sink, clearing, associate or bind');
  const config = loadConfig();
  const {
    DATABASE_URL: database, GRIDLOCK_INTENT_ENCRYPTION_KEY: storage, BLOXCHAIN_RPC_URL: sourceRpc,
    BLOXCHAIN_ACCOUNT_ADDRESS: governed, GRIDLOCK_APPROVAL_SINK: sink, GRIDLOCK_CLEARING_HOUSE: house,
  } = config;
  if (config.GRIDLOCK_MODE !== 'testnet' || !process.argv.includes('--write-testnet') || !database || !storage || !sourceRpc || !governed) {
    throw new Error('Configure the development database, intent key and Sepolia governed Account; pass --write-testnet');
  }
  const source = createBloxchainProbe(sourceRpc).client;
  if (await source.getChainId() !== 11155111 || !(await inspectAccount(source, governed)).isAccount) {
    throw new Error('No supported governed Account on Ethereum Sepolia');
  }
  const pool = createDatabase(database);
  try {
    if (step === 'sink' || step === 'bind') {
      if (!config.BLOXCHAIN_REQUESTER_PRIVATE_KEY) throw new Error('Configure an authorized dedicated Sepolia deployer key');
      const signer = privateKeyToAccount(config.BLOXCHAIN_REQUESTER_PRIVATE_KEY);
      const runner = createTransactionRunner(pool, source, signer, storage, sepolia);
      if (step === 'sink') {
        const receipt = await runner('deploy:sink:' + governed, undefined, await deploymentData('ApprovalSink', [governed, 296n, testnetRouter]));
        if (!receipt.contractAddress) throw new Error('ApprovalSink deployment has no address');
        console.log('GRIDLOCK_APPROVAL_SINK=' + receipt.contractAddress, 'receipt:', receipt.transactionHash);
        return;
      }
      if (!sink || !house || !config.HEDERA_RPC_URL) throw new Error('Configure both deployed addresses and Hedera RPC before binding');
      const destination = createHederaClient(config.HEDERA_RPC_URL);
      if (await destination.getChainId() !== 296 || !await destination.getCode({ address: house })) {
        throw new Error('ClearingHouse code unavailable on Hedera Testnet');
      }
      const bound = await source.readContract({ address: sink, abi: approvalSinkAbi, functionName: 'clearingHouse' });
      if (isAddressEqual(bound, house)) {
        console.log('ApprovalSink is already bound to', house);
        return;
      }
      if (!isAddressEqual(bound, zeroAddress)) throw new Error('ApprovalSink is permanently bound elsewhere');
      const receipt = await runner('deploy:bind:' + sink, sink, encodeFunctionData({ abi: approvalSinkAbi, functionName: 'bindDestination', args: [house] }));
      console.log('Binding receipt:', receipt.transactionHash);
      return;
    }
    const {
      HEDERA_RPC_URL: rpc, HEDERA_SETTLEMENT_ASSET_ADDRESS: asset, HEDERA_EXECUTOR_PRIVATE_KEY: executorKey,
      GRIDLOCK_ATTESTOR_PRIVATE_KEY: relayKey, GRIDLOCK_ADMIN_ADDRESS: admin,
    } = config;
    if (!sink || !rpc || !asset || !executorKey || !relayKey || !admin) {
      throw new Error('Configure the sink, Hedera testnet asset, executor, relay and separate admin address');
    }
    const sinkAccount = await source.readContract({ address: sink, abi: approvalSinkAbi, functionName: 'governedAccount' });
    if (!isAddressEqual(sinkAccount, governed)) throw new Error('ApprovalSink account mismatch');
    const executor = privateKeyToAccount(executorKey);
    const relay = privateKeyToAccount(relayKey);
    if (isAddressEqual(executor.address, relay.address) || isAddressEqual(executor.address, admin) || isAddressEqual(relay.address, admin)) {
      throw new Error('Executor, relay and admin must have separate identities');
    }
    const destination = createHederaClient(rpc);
    const runner = createTransactionRunner(pool, destination, executor, storage);
    if (step === 'associate') {
      if (!house) throw new Error('Configure the deployed ClearingHouse before association');
      const heldAsset = await destination.readContract({ address: house, abi: clearingHouseAbi, functionName: 'asset' });
      if (!isAddressEqual(heldAsset, asset)) throw new Error('Unexpected ClearingHouse asset');
      const receipt = await runner('deploy:associate:' + house, house, encodeFunctionData({ abi: clearingHouseAbi, functionName: 'associateAsset' }));
      console.log('HTS association receipt:', receipt.transactionHash);
      return;
    }
    const receipt = await runner('deploy:clearing:' + sink, undefined, await deploymentData('ClearingHouse', [
      asset, 11155111n, governed, sink, relay.address, executor.address, admin,
    ]));
    if (!receipt.contractAddress) throw new Error('ClearingHouse deployment has no address');
    console.log('GRIDLOCK_CLEARING_HOUSE=' + receipt.contractAddress, 'receipt:', receipt.transactionHash);
  } finally {
    await pool.end();
  }
}

try { await deploy(); }
catch (error) {
  console.error(error?.constructor === Error ? (error as Error).message : rpcCategory(error));
  process.exitCode = 1;
}
