import { normalize } from 'viem/ens';
import { loadConfig } from '../../apps/api/src/config.js';
import { createEnsClient, discoverEns, inspectEthParent, officialEthRegistry, officialResolver } from '../../apps/api/src/integrations/ens/probe.js';
import { report, rpcCategory } from './results.js';
import type { Result } from './results.js';

const config = loadConfig();
const url = config.ENS_RPC_URL ?? (process.argv.includes('--public-rpc') ? 'https://ethereum-sepolia-rpc.publicnode.com' : undefined);
const results: Result[] = [];
if (!url) {
  results.push({ component: 'ENS-01', status: 'BLOCKED', details: 'ENS_RPC_URL missing; or pass --public-rpc for a read-only public endpoint' });
} else {
  const client = createEnsClient(url);
  const resolver = config.ENS_RESOLVER_ADDRESS ?? officialResolver;
  try {
    const chain = await client.getChainId();
    if (chain !== 11155111) throw new Error('Wrong chain');
    const block = (await client.getBlock({ blockTag: 'safe' })).number;
    const [resolverCode, registryCode] = await Promise.all([
      client.getCode({ address: resolver, blockNumber: block }),
      client.getCode({ address: officialEthRegistry, blockNumber: block }),
    ]);
    if (!resolverCode || !registryCode) throw new Error('Resolver or registry missing bytecode');
    results.push({ component: 'ENS-01', status: 'PASS', details: `Sepolia ${chain}, code at resolver ${resolver} and ETH Registry ${officialEthRegistry} at block ${block}` });
    const probes = [...new Set([config.ENS_PROBE_NAME ?? 'vitalik.eth', 'vitalik.eth', 'karatum.eth', 'test.offchaindemo.eth'])];
    let resolvedName: Awaited<ReturnType<typeof discoverEns>> | undefined;
    for (const name of probes) {
      try {
        const entry = await discoverEns(client, name, resolver, block);
        if (entry.address && entry.resolver) { resolvedName = entry; break; }
      } catch { /* A fixture can lack records. Continue to the next known probe. */ }
    }
    results.push({ component: 'ENS-02', status: resolvedName ? 'PASS' : 'FAIL', details: resolvedName ? JSON.stringify(resolvedName) : 'No configured or public probe returned a wallet and resolver' });
    const parent = normalize(config.ENS_PARENT_NAME ?? 'gridlock.eth');
    try {
      const state = await inspectEthParent(client, parent, block);
      const matches = state.owner && state.owner.toLowerCase() === config.ENS_REGISTRAR_WALLET;
      results.push({ component: 'ENS-03', status: state.available || matches ? 'PASS' : 'BLOCKED',
        details: `${parent} at block ${block}: available=${state.available}, owner=${state.owner ?? 'none'}, configured holder matches=${Boolean(matches)}. This is a read-only check.`,
        nextAction: state.available ? 'Register in the Sepolia ENS app with a funded development wallet' : 'Confirm role and record permissions in the Sepolia ENS app' });
    } catch {
      results.push({ component: 'ENS-03', status: 'BLOCKED', details: 'Namespace authority not verified' });
    }
    results.push({ component: 'ENS-05', status: resolvedName ? 'PASS' : 'BLOCKED',
      details: resolvedName ? 'Discovery returned a verified public name; optional missing records remain null, and service endpoints were not fetched' : 'No name available to discover' });
  } catch (error) {
    results.push({ component: 'ENS-01', status: 'FAIL', details: rpcCategory(error), nextAction: 'Verify the Sepolia HTTPS endpoint and published ENSv2 deployments' });
  }
}
results.push({ component: 'ENS-04', status: 'BLOCKED', details: 'Requires an authorized Sepolia ENS record update', nextAction: 'Use ENS app with an authorized development wallet, then run discovery to read the value' });
report(results);
