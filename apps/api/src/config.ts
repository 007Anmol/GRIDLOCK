import { addressSchema, hashSchema } from '@gridlock/shared';
import { z } from 'zod';

const optional = <T extends z.ZodType>(schema: T) => z.preprocess(value => value === '' ? undefined : value, schema.optional());
const webUrl = z.url({ protocol: /^https?$/ });
const evmKey = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform(value => value as `0x${string}`);
const nativeID = z.string().regex(/^0\.0\.[1-9][0-9]*$/);
const sdkKey = z.string().regex(/^(?:0x)?(?:[0-9a-fA-F]{2}){32,100}$/);
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  GRIDLOCK_MODE: z.enum(['local', 'testnet']).default('local'),
  PORT: z.preprocess(value => value === undefined ? '4000' : value, z.string().regex(/^[0-9]{1,5}$/).transform(Number).pipe(z.number().int().min(1).max(65535))),
  WEB_ORIGIN: webUrl.refine(value => new URL(value).origin === value).default('http://localhost:3000'),
  DATABASE_URL: optional(z.url({ protocol: /^postgres(?:ql)?$/ })),
  OPENAI_API_KEY: optional(z.string().min(12)),
  OPENAI_MODEL: optional(z.string().regex(/^[\w.:-]+$/)),
  GEMINI_API_KEY: optional(z.string().min(12)),
  GEMINI_MODEL: optional(z.string().regex(/^[a-z0-9-]{1,100}$/)),
  GRIDLOCK_CLEARING_HOUSE: optional(addressSchema),
  GRIDLOCK_APPROVAL_SINK: optional(addressSchema),
  GRIDLOCK_ATTESTOR_PRIVATE_KEY: optional(evmKey),
  GRIDLOCK_INTENT_ENCRYPTION_KEY: optional(evmKey),
  GRIDLOCK_ADMIN_ADDRESS: optional(addressSchema),
  GRIDLOCK_MAX_WHBAR_ATOMS: optional(z.string().regex(/^[1-9][0-9]{0,17}$/)),
  HEDERA_RPC_URL: optional(webUrl), HEDERA_MIRROR_URL: optional(webUrl),
  HEDERA_OPERATOR_ID: optional(nativeID), HEDERA_OPERATOR_PRIVATE_KEY: optional(sdkKey),
  HEDERA_OPERATOR_KEY_TYPE: z.enum(['ECDSA', 'ED25519']).default('ECDSA'),
  HEDERA_HCS_TOPIC_ID: optional(nativeID), HEDERA_HCS_SUBMIT_KEY: optional(sdkKey),
  HEDERA_EXECUTOR_PRIVATE_KEY: optional(evmKey), HEDERA_TREASURY_PRIVATE_KEY: optional(evmKey),
  HEDERA_SETTLEMENT_ASSET_ADDRESS: optional(addressSchema),
  HEDERA_DEFI_QUOTE_INPUT: optional(z.string().regex(/^[1-9][0-9]{0,17}$/)),
  ENS_RPC_URL: optional(webUrl), ENS_PARENT_NAME: optional(z.string().min(1).max(255)),
  ENS_PROBE_NAME: optional(z.string().min(1).max(255)), ENS_REGISTRAR_WALLET: optional(addressSchema),
  ENS_RESOLVER_ADDRESS: optional(addressSchema),
  BLOXCHAIN_RPC_URL: optional(webUrl), BLOXCHAIN_ACCOUNT_ADDRESS: optional(addressSchema),
  BLOXCHAIN_REQUESTER_PRIVATE_KEY: optional(evmKey), BLOXCHAIN_APPROVAL_TX_HASH: optional(hashSchema),
});

export type Config = z.infer<typeof schema>;
export function loadConfig(input: Record<string, string | undefined> = process.env): Config {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Error('Invalid environment variables: ' + parsed.error.issues.map(issue => issue.path.join('.')).join(', '));
  return parsed.data;
}
