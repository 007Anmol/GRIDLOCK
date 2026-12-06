import { addressSchema, chainSchema, hashSchema, parseAmount } from '@gridlock/shared';
import { encodeAbiParameters, keccak256, parseAbiParameters } from 'viem';
import { z } from 'zod';

export const deploymentSchema = z.object({ chainId: chainSchema, address: addressSchema, name: z.string().min(1), tx: hashSchema.optional() });
const canonicalFields = parseAbiParameters('uint256 sourceChain, address account, uint256 destinationChain, address destination, bytes32 operationType, bytes32 payload, uint64 nonce, uint64 expiry');
const termsFields = parseAbiParameters('address recipient, uint256 amount');

export function smokeOperationPayload(recipient: string, amount: string) {
  return keccak256(encodeAbiParameters(termsFields, [addressSchema.parse(recipient), parseAmount(amount)]));
}

export interface SmokeAuthorization {
  sourceChain: number;
  account: string;
  destinationChain: number;
  destination: string;
  operationType: `0x${string}`;
  payload: `0x${string}`;
  nonce: bigint;
  expiry: bigint;
}

const maxU64 = (1n << 64n) - 1n;

export function smokeAuthorizationHash(authorization: SmokeAuthorization) {
  const { sourceChain, account, destinationChain, destination, operationType, payload, nonce, expiry } = authorization;
  if (nonce < 0n || nonce > maxU64 || expiry <= 0n || expiry > maxU64) throw new RangeError('Invalid authorization nonce or expiry');
  return keccak256(encodeAbiParameters(canonicalFields, [
    BigInt(chainSchema.parse(sourceChain)), addressSchema.parse(account),
    BigInt(chainSchema.parse(destinationChain)), addressSchema.parse(destination),
    hashSchema.parse(operationType), hashSchema.parse(payload), nonce, expiry,
  ]));
}

export function isSmokeAuthorizationCurrent(authorization: SmokeAuthorization, now: bigint) {
  return now >= 0n && authorization.expiry > now && authorization.expiry <= maxU64;
}

export * from './clearing.js';
