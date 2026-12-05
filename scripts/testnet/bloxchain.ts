import { loadConfig } from '../../apps/api/src/config.js';
import { inspectAccount } from '@bloxchain/sdk';
import { createBloxchainProbe, officialContracts } from '../../apps/api/src/integrations/bloxchain/probe.js';
import { report, rpcCategory } from './results.js';
import type { Result } from './results.js';

const config = loadConfig();
const url = config.BLOXCHAIN_RPC_URL ?? (process.argv.includes('--public-rpc') ? 'https://ethereum-sepolia-rpc.publicnode.com' : undefined);
const results: Result[] = [];
try {
  const { client, account } = createBloxchainProbe(url ?? 'http://127.0.0.1:8545', config.BLOXCHAIN_ACCOUNT_ADDRESS);
  if (typeof account.owner !== 'function') throw new Error('Missing SecureOwnable owner API');
  results.push({ component: 'BLX-01', status: 'PASS', details: 'Official SecureOwnable wrapper imported and initialized; constructor smoke only' });
  if (!url) {
    results.push({ component: 'BLX-02', status: 'BLOCKED', details: 'BLOXCHAIN_RPC_URL missing; or pass --public-rpc' });
  } else {
    try {
      const chain = await client.getChainId();
      if (chain !== 11155111) throw new Error('Wrong chain');
      const block = await client.getBlockNumber();
      await Promise.all(Object.entries(officialContracts).map(async ([name, address]) => {
        const code = await client.getCode({ address, blockNumber: block });
        if (!code || code === '0x') throw new Error(name + ' code absent');
      }));
      results.push({ component: 'BLX-02', status: 'PASS', details: `Sepolia block ${block}; BasicFactory, BasicAccount template and EngineBlox have bytecode ${JSON.stringify(officialContracts)}` });
      if (config.BLOXCHAIN_ACCOUNT_ADDRESS) {
        const address = config.BLOXCHAIN_ACCOUNT_ADDRESS;
        const code = await client.getCode({ address });
        const template = officialContracts.BasicAccount.slice(2).toLowerCase();
        if (code?.toLowerCase() !== '0x363d3d373d3d3d363d73' + template + '5af43d82803e903d91602b57fd5bf3') {
          throw new Error('Configured account is not a verified minimal proxy to the catalog template');
        }
        const inspection = await inspectAccount(client, address);
        if (!inspection.isAccount) throw new Error('Configured account failed the official SDK account inspection');
        results.push({ component: 'BLX-03 inspect existing', status: 'PASS', details: `Account ${address}; owner ${await account.owner()}; factory creation receipt still required` });
      }
      if (config.BLOXCHAIN_APPROVAL_TX_HASH) {
        const receipt = await client.getTransactionReceipt({ hash: config.BLOXCHAIN_APPROVAL_TX_HASH });
        results.push({ component: 'REL-04 receipt retrieval', status: 'PASS', details: `Transaction ${receipt.transactionHash}, block ${receipt.blockNumber}, status ${receipt.status}, logs ${receipt.logs.length}; governance binding not verified` });
      }
    } catch (error) {
      results.push({ component: results.some(item => item.component === 'BLX-02') ? 'Governed account or receipt lookup' : 'BLX-02', status: 'FAIL', details: rpcCategory(error), nextAction: 'Verify Sepolia RPC and official catalog' });
    }
  }
} catch (error) {
  results.push({ component: 'BLX-01', status: 'FAIL', details: rpcCategory(error) });
}
results.push(
  { component: 'BLX-03 creation', status: 'BLOCKED', details: 'Needs a funded and explicitly authorized development Account deployment' },
  { component: 'BLX-04', status: 'BLOCKED', details: 'Needs a dedicated governed Account and permitted target' },
  { component: 'BLX-05', status: 'BLOCKED', details: 'Needs a configured genuine Account and protected operation' },
  { component: 'BLX-06', status: 'BLOCKED', details: 'No governance receipt and exact approval event verified' },
);
report(results);
