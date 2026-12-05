import { createPublicClient, http, parseAbi, zeroAddress } from 'viem';
import type { Address, PublicClient } from 'viem';
import { hederaTestnet } from 'viem/chains';
import { addressSchema } from '@gridlock/shared';
import { z } from 'zod';

export const testnetRouter = '0x0000000000000000000000000000000000004b40';
export const testnetWhbar = '0x0000000000000000000000000000000000003ad2';
const routerAbi = parseAbi(['function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)', 'function factory() view returns (address)']);
const factoryAbi = parseAbi(['function getPair(address tokenA, address tokenB) view returns (address pair)', 'function allPairsLength() view returns (uint256)', 'function allPairs(uint256) view returns (address)']);
const pairAbi = parseAbi(['function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 timestamp)', 'function token0() view returns (address)', 'function token1() view returns (address)']);
export class QuoteUnavailable extends Error {}

export function createHederaClient(url: string): PublicClient {
  return createPublicClient({ chain: hederaTestnet, transport: http(url, { timeout: 8000, retryCount: 0 }) });
}

export async function mirrorRead(base: string, path: string): Promise<unknown> {
  const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Mirror Node HTTP ' + response.status);
  return response.json();
}

export const hederaAccountSchema = z.object({
  account: z.string(), evm_address: addressSchema.nullable().optional(),
  balance: z.object({
    balance: z.number().int().nonnegative().refine(Number.isSafeInteger),
    tokens: z.array(z.object({ token_id: z.string(), balance: z.number().int().nonnegative().refine(Number.isSafeInteger) })),
  }),
});

export async function v1DirectQuote(client: ReturnType<typeof createHederaClient>, outputAsset: `0x${string}`, amountIn: bigint) {
  const routerCode = await client.getCode({ address: testnetRouter });
  if (!routerCode) throw new QuoteUnavailable('Testnet router bytecode missing');
  const factory = await client.readContract({ address: testnetRouter, abi: routerAbi, functionName: 'factory' });
  const path = [testnetWhbar, outputAsset] as const;
  const pair = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'getPair', args: path });
  if (pair === zeroAddress) throw new QuoteUnavailable('The V1 factory has no direct WHBAR pair for that test asset');
  const [amounts, reserves, decimals] = await Promise.all([
    client.readContract({ address: testnetRouter, abi: routerAbi, functionName: 'getAmountsOut', args: [amountIn, [...path]] }),
    client.readContract({ address: pair, abi: pairAbi, functionName: 'getReserves' }),
    client.readContract({ address: outputAsset, abi: parseAbi(['function decimals() view returns (uint8)']), functionName: 'decimals' }),
  ]);
  const output = amounts[1];
  if (!output || reserves[0] === 0n || reserves[1] === 0n) throw new QuoteUnavailable('Zero route liquidity or output');
  return { pair, router: testnetRouter, inputAsset: testnetWhbar, outputAsset, amountIn, output, reserves, decimals };
}

export async function discoverV1Candidates(client: PublicClient, limit = 16): Promise<Address[]> {
  const factory = await client.readContract({ address: testnetRouter, abi: routerAbi, functionName: 'factory' });
  const count = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'allPairsLength' });
  const size = BigInt(limit) < count ? limit : Number(count);
  const addresses = new Set<Address>();
  for (let offset = 0; offset < size; offset += 4) {
    const calls = Array.from({ length: Math.min(4, size - offset) }, async (_, index) => {
      const pair = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'allPairs', args: [count - 1n - BigInt(offset + index)] });
      const [first, second, reserves] = await Promise.all([
        client.readContract({ address: pair, abi: pairAbi, functionName: 'token0' }),
        client.readContract({ address: pair, abi: pairAbi, functionName: 'token1' }),
        client.readContract({ address: pair, abi: pairAbi, functionName: 'getReserves' }),
      ]);
      if (reserves[0] === 0n || reserves[1] === 0n) return;
      if (first.toLowerCase() === testnetWhbar) return second;
      if (second.toLowerCase() === testnetWhbar) return first;
    });
    for (const result of await Promise.allSettled(calls)) {
      if (result.status === 'fulfilled' && result.value) addresses.add(result.value);
    }
  }
  return [...addresses];
}
