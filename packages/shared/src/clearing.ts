import { z } from 'zod';
import { addressSchema, amountSchema, hashSchema } from './base.js';

export const maxObligations = 12;
export const maxParticipants = 6;
export const maxTransfers = 5;
export const maxLegAmount = (1n << 96n) - 1n;

export const positiveLegSchema = amountSchema.refine(value => BigInt(value) > 0n && BigInt(value) <= maxLegAmount);
export const uint64Schema = amountSchema.refine(value => BigInt(value) < 2n ** 64n);
const instant = z.number().int().nonnegative().max(253402300799);
const signature = z.string().regex(/^0x[0-9a-fA-F]{130}$/).transform(value => value as `0x${string}`);
export const registrationSchema = z.strictObject({
  debtor: addressSchema, creditor: addressSchema, debtorName: z.string().min(1).max(255), creditorName: z.string().min(1).max(255),
  amount: positiveLegSchema, createdAt: instant, dueAt: instant, validUntil: instant, nonce: uint64Schema,
  nettingConsent: z.boolean(), debtorSignature: signature.optional(), creditorSignature: signature.optional(),
});
export const clearingDomainFields = [
  { name: 'name', type: 'string' }, { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' },
] as const;
export const obligationFields = [
  { name: 'debtorId', type: 'bytes32' }, { name: 'creditorId', type: 'bytes32' },
  { name: 'debtor', type: 'address' }, { name: 'creditor', type: 'address' }, { name: 'asset', type: 'address' },
  { name: 'amount', type: 'uint96' }, { name: 'createdAt', type: 'uint64' }, { name: 'dueAt', type: 'uint64' },
  { name: 'validUntil', type: 'uint64' }, { name: 'nonce', type: 'uint64' }, { name: 'nettingConsent', type: 'bool' },
] as const;
const canonicalFields = (expected: readonly { type: string; name: string }[]) =>
  z.array(z.strictObject({ type: z.string(), name: z.string() })).refine(actual => actual.length === expected.length
    && actual.every((field, i) => field.type === expected[i]?.type && field.name === expected[i]?.name));
export const signingDocumentSchema = z.strictObject({
  id: hashSchema,
  registration: registrationSchema,
  typedData: z.strictObject({
    domain: z.strictObject({ name: z.literal('GRIDLOCK ClearingHouse'), version: z.literal('1'), chainId: z.literal(296), verifyingContract: addressSchema }),
    primaryType: z.literal('ObligationTerms'),
    types: z.strictObject({ EIP712Domain: canonicalFields(clearingDomainFields), ObligationTerms: canonicalFields(obligationFields) }),
    message: z.strictObject({
      debtorId: hashSchema, creditorId: hashSchema, debtor: addressSchema, creditor: addressSchema, asset: addressSchema,
      amount: positiveLegSchema, createdAt: uint64Schema, dueAt: uint64Schema, validUntil: uint64Schema, nonce: uint64Schema, nettingConsent: z.boolean(),
    }),
  }),
}).refine(({ registration: form, typedData: { message } }) =>
  message.debtor === form.debtor && message.creditor === form.creditor && message.amount === form.amount
  && message.createdAt === String(form.createdAt) && message.dueAt === String(form.dueAt)
  && message.validUntil === String(form.validUntil) && message.nonce === form.nonce && message.nettingConsent === form.nettingConsent);
export type SigningDocument = z.infer<typeof signingDocumentSchema>;
export const signedAmountSchema = z.union([amountSchema, z.string().regex(/^-[1-9][0-9]*$/).max(79)
  .transform(value => value.slice(1)).pipe(amountSchema).transform(value => '-' + value)]);
export const participantSchema = z.object({
  id: hashSchema, wallet: addressSchema, label: z.string().min(1).max(80),
  ensName: z.string().max(255).nullable(), balance: amountSchema.nullable(),
});
export const obligationSchema = z.object({
  id: hashSchema, debtorId: hashSchema, creditorId: hashSchema,
  debtor: addressSchema, creditor: addressSchema, asset: addressSchema, chainId: z.number().int().positive(),
  amount: positiveLegSchema, createdAt: z.number().int().nonnegative(),
  dueAt: z.number().int().nonnegative(), validUntil: z.number().int().nonnegative(),
  nettingConsent: z.boolean(), state: z.enum(['ACTIVE', 'RESERVED', 'SETTLED', 'CANCELLED']),
});
export const transferSchema = z.object({
  payer: addressSchema, recipient: addressSchema, amount: positiveLegSchema,
});
export const proposalSchema = z.object({
  asset: addressSchema, chainId: z.number().int().positive(),
  obligationIds: z.array(hashSchema).min(1).max(maxObligations),
  cycleEdgeIds: z.array(hashSchema).max(maxObligations),
  positions: z.array(z.object({
    wallet: addressSchema, net: signedAmountSchema, available: amountSchema.nullable(), shortfall: amountSchema.nullable(),
  })).max(maxParticipants),
  transfers: z.array(transferSchema).max(maxTransfers),
  gross: amountSchema, net: amountSchema, offset: amountSchema,
  reductionBps: z.number().int().min(0).max(10000),
});
export const phaseEventSchema = z.object({
  stage: z.enum(['REGISTERED', 'CLEARED', 'REJECTED', 'AUTHORIZED', 'RESERVED', 'FUNDING_REQUIRED', 'FUNDED', 'SETTLED']),
  message: z.string(), transaction: hashSchema.nullable(),
});
export const dashboardSchema = z.object({
  mode: z.enum(['FIXTURE', 'LOCAL_CHAIN', 'TESTNET']),
  asOf: z.iso.datetime(),
  participants: z.array(participantSchema),
  obligations: z.array(obligationSchema),
  proposals: z.array(proposalSchema),
  events: z.array(phaseEventSchema),
  deployment: z.object({ chainId: z.number().int().positive(), clearingHouse: addressSchema, approvalSink: addressSchema }).nullable(),
  audit: z.object({ topic: z.string().regex(/^0\.0\.[1-9]\d*$/), sequence: amountSchema, transactionId: z.string().min(1).max(100) }).optional(),
});

export type Participant = z.infer<typeof participantSchema>;
export type Obligation = z.infer<typeof obligationSchema>;
export type Transfer = z.infer<typeof transferSchema>;
export type ClearingProposal = z.infer<typeof proposalSchema>;
export type Dashboard = z.infer<typeof dashboardSchema>;
