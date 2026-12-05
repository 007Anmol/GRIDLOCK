import { z } from 'zod';

export const chains = { hedera: 296, sepolia: 11155111 } as const;
export const chainSchema = z.union([z.literal(chains.hedera), z.literal(chains.sepolia)]);
export const agentIdSchema = z.uuid();
export const addressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform(value => value.toLowerCase() as `0x${string}`);
export const hashSchema = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform(value => value.toLowerCase() as `0x${string}`);
export const amountSchema = z.string().max(78).regex(/^(0|[1-9][0-9]*)$/)
  .pipe(z.string().refine(value => BigInt(value) < 2n ** 256n, 'Amount exceeds uint256'));
export const parseAmount = (value: string) => BigInt(amountSchema.parse(value));
export const serializeAmount = (value: bigint) => amountSchema.parse(value.toString());
export const transactionStatus = z.enum(['PREPARED', 'SUBMITTED', 'UNKNOWN', 'CONFIRMED', 'REVERTED', 'NOT_INCLUDED']);
export const integrationStatus = z.enum(['UNCONFIGURED', 'CONFIGURED', 'CONNECTED', 'DEGRADED', 'ERROR']);
export const integrationNames = ['Database', 'Hedera', 'ENS', 'ParticleCS', 'LLM'] as const;
export const integrationSchema = z.object({
  name: z.enum(integrationNames),
  status: integrationStatus,
  lastVerifiedAt: z.iso.datetime().nullable(),
});
export const healthSchema = z.object({
  service: z.literal('gridlock-api'),
  status: z.enum(['healthy', 'degraded']),
  environment: z.enum(['development', 'test', 'production']),
  timestamp: z.iso.datetime(),
  uptime: z.number().int().nonnegative(),
});
export const responseSchema = <T extends z.ZodType>(data: T) => z.object({ data, requestId: z.uuid() }).strict();
export const apiErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), requestId: z.uuid(), retryable: z.boolean() }),
});
export const transactionSchema = z.object({
  chainId: chainSchema, hash: hashSchema.nullable(), nativeId: z.string().max(96).nullable(),
  state: transactionStatus,
}).refine(transaction => Boolean(transaction.hash || transaction.nativeId), 'Transaction identifier required');

export function explorerTransaction(chain: z.infer<typeof chainSchema>, hash: string): string {
  const id = hashSchema.parse(hash);
  return chain === chains.hedera ? 'https://hashscan.io/testnet/transaction/' + id : 'https://sepolia.etherscan.io/tx/' + id;
}
