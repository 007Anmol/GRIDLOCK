import { SecureOwnable } from '@bloxchain/sdk';
import { createPublicClient, http } from 'viem';
import type { Address, PublicClient } from 'viem';
import { sepolia } from 'viem/chains';

// Source: Bloxchain Protocol's official createx-v1.1.0 catalog, Sepolia.
export const officialContracts = {
  BasicFactory: '0xd0b7fb73518a6f02a06213c909ecb9f410c48da8',
  BasicAccount: '0xcd82b509a099b69e612ebc8c20bbe9f900b17402',
  EngineBlox: '0x3500b5a7b73d691b32cec7bb7346dc16e78808a3',
} satisfies Record<string, Address>;

export function createBloxchainProbe(url: string, address?: Address): { client: PublicClient; account: SecureOwnable } {
  const transport = http(url, { retryCount: 0, timeout: 8000 });
  const client = createPublicClient({ chain: sepolia, transport });
  const account = new SecureOwnable(client, undefined, address ?? officialContracts.BasicAccount, sepolia);
  return { client, account };
}
