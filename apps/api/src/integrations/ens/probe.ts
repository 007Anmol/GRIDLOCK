import { createPublicClient, http, parseAbi, zeroAddress } from 'viem';
import type { PublicClient } from 'viem';
import { sepolia } from 'viem/chains';
import { normalize } from 'viem/ens';
import { addressSchema } from '@gridlock/shared';

export const officialResolver = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';
export const officialEthRegistry = '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4';
export const officialEthRegistrar = '0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3';

export function createEnsClient(url: string): PublicClient {
  return createPublicClient({ chain: sepolia, ccipRead: false, transport: http(url, { retryCount: 0, timeout: 8000 }) });
}

export async function inspectEthParent(client: PublicClient, name: string, blockNumber: bigint) {
  const [label, suffix, tail] = normalize(name).split('.');
  if (!label || suffix !== 'eth' || tail) throw new Error('Parent probe expects a second-level .eth name');
  const [available, owner] = await Promise.all([
    client.readContract({ address: officialEthRegistrar, abi: parseAbi(['function isAvailable(string label) view returns (bool)']),
      functionName: 'isAvailable', args: [label], blockNumber }),
    client.readContract({ address: officialEthRegistry, abi: parseAbi(['function findOwner(string label) view returns (address)']),
      functionName: 'findOwner', args: [label], blockNumber }),
  ]);
  return { available, owner: owner === zeroAddress ? null : owner };
}

export async function discoverEns(client: ReturnType<typeof createEnsClient>, name: string, universalResolverAddress: `0x${string}`, blockNumber: bigint) {
  const normalized = normalize(name);
  const options = { name: normalized, universalResolverAddress, blockNumber };
  const address = await client.getEnsAddress(options);
  const resolver = await client.getEnsResolver(options).catch(() => null);
  const textOptions = (...keys: string[]) => Promise.all(keys.map(key => client.getEnsText({ ...options, key })));
  const [endpoint, description, chain, settlement, smoke] = await textOptions('agent.endpoint', 'description', 'gridlock.settlement.chain', 'gridlock.settlement.address', 'gridlock.smoke');
  const safeEndpoint = endpoint && endpoint.length <= 512 && URL.canParse(endpoint) && new URL(endpoint).protocol === 'https:' ? endpoint : null;
  const settlementAddress = addressSchema.safeParse(settlement);
  return {
    name: normalized, address: address === zeroAddress ? null : address,
    resolver: resolver === zeroAddress ? null : resolver,
    endpoint: safeEndpoint, description: description?.slice(0, 500) ?? null,
    settlementChain: chain && /^[0-9]{1,10}$/.test(chain) ? chain : null,
    settlementAddress: settlementAddress.success ? settlementAddress.data : null,
    smoke: smoke?.slice(0, 80) ?? null,
  };
}
