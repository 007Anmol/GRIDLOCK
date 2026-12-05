import { readFile } from 'node:fs/promises';
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem';
import type { Hex } from 'viem';
import { foundry } from 'viem/chains';
import { loadConfig } from '../../apps/api/src/config.js';
import { rpcCategory } from './results.js';

process.on('uncaughtException', error => {
  console.error('FAIL: Counter smoke failed:', rpcCategory(error));
  console.error('Reconcile any printed transaction hash before retrying.');
  process.exitCode = 1;
});

const config = loadConfig();
const target = process.argv.includes('--hedera') ? 'hedera' : process.argv.includes('--sepolia') ? 'sepolia' : 'local';
const local = target === 'local';
const chainId = target === 'hedera' ? 296 : target === 'sepolia' ? 11155111 : 31337;
const localPort = process.env.GRIDLOCK_ANVIL_PORT ?? '8545';
if (!/^[1-9][0-9]{0,4}$/.test(localPort) || Number(localPort) > 65535) throw new Error('Invalid local Anvil port');
const url = target === 'hedera' ? config.HEDERA_RPC_URL : target === 'sepolia' ? config.BLOXCHAIN_RPC_URL : 'http://127.0.0.1:' + localPort;
const key = target === 'hedera' ? config.HEDERA_EXECUTOR_PRIVATE_KEY : config.BLOXCHAIN_REQUESTER_PRIVATE_KEY;
if (!url || (!local && (config.GRIDLOCK_MODE !== 'testnet' || !key || !process.argv.includes('--write-dev')))) {
  console.error('BLOCKED: Explicit --write-dev, testnet mode, RPC and a dedicated signer are required for a public smoke deployment.');
  process.exit(2);
}

const transport = http(url, { timeout: 10000, retryCount: 0 });
const chain = { ...foundry, id: chainId, name: target };
const client = createPublicClient({ chain, transport });
if (await client.getChainId() !== chainId) throw new Error('RPC chain mismatch');
const account = local ? (await createWalletClient({ chain, transport }).getAddresses())[0] :
  (await import('viem/accounts')).privateKeyToAccount(key as Hex);
if (!account) throw new Error('No development signer');
const wallet = createWalletClient({ account, chain, transport });
const raw = JSON.parse(await readFile(new URL('../../contracts/out/SmokeCounter.sol/SmokeCounter.json', import.meta.url), 'utf8')) as { bytecode: { object: Hex } };
const abi = parseAbi(['constructor(address initialOwner)', 'function count() view returns (uint256)', 'function increment()', 'event CountChanged(uint256 count)']);
const owner = typeof account === 'string' ? account : account.address;
const hash = await wallet.deployContract({ abi, bytecode: raw.bytecode.object, args: [owner] });
console.log('Deployment transaction:', hash);
const deploy = await client.waitForTransactionReceipt({ hash, timeout: 45000 });
if (deploy.status !== 'success' || !deploy.contractAddress) throw new Error('Smoke deployment failed');
const address = deploy.contractAddress;
if (await client.readContract({ address, abi, functionName: 'count' }) !== 0n) throw new Error('Invalid initial count');
const { request } = await client.simulateContract({ account, address, abi, functionName: 'increment' });
const update = await wallet.writeContract(request);
console.log('Update transaction:', update);
const receipt = await client.waitForTransactionReceipt({ hash: update, timeout: 45000 });
if (receipt.status !== 'success' || await client.readContract({ address, abi, functionName: 'count' }) !== 1n) throw new Error('Smoke update failed');
console.log('PASS:', chainId, address, 'count=1');
