import { encodeAbiParameters, hashTypedData, keccak256, parseAbi } from 'viem';
import { obligationFields } from '@gridlock/shared';
import type { Address, Hash } from 'viem';

const batchFields = [
  { name: 'batchId', type: 'bytes32' }, { name: 'asset', type: 'address' },
  { name: 'obligationIdsHash', type: 'bytes32' }, { name: 'transfersHash', type: 'bytes32' },
  { name: 'expiresAt', type: 'uint64' },
] as const;
const attestationFields = [
  { name: 'operationHash', type: 'bytes32' }, { name: 'sourceChainId', type: 'uint256' },
  { name: 'sourceAccount', type: 'address' }, { name: 'sourceSink', type: 'address' },
  { name: 'sourceTxHash', type: 'bytes32' }, { name: 'sourceLogIndex', type: 'uint32' },
  { name: 'nonce', type: 'uint64' }, { name: 'expiresAt', type: 'uint64' },
] as const;
const transferFields = [
  { name: 'payer', type: 'address' }, { name: 'recipient', type: 'address' }, { name: 'amount', type: 'uint96' },
] as const;
export interface ObligationTerms {
  debtorId: Hash; creditorId: Hash; debtor: Address; creditor: Address; asset: Address;
  amount: bigint; createdAt: bigint; dueAt: bigint; validUntil: bigint; nonce: bigint; nettingConsent: boolean;
}
export interface BatchTerms {
  batchId: Hash; asset: Address; obligationIdsHash: Hash; transfersHash: Hash; expiresAt: bigint;
}
export interface SettlementAttestation {
  operationHash: Hash; sourceChainId: bigint; sourceAccount: Address; sourceSink: Address;
  sourceTxHash: Hash; sourceLogIndex: number; nonce: bigint; expiresAt: bigint;
}
export interface SettlementTransfer { payer: Address; recipient: Address; amount: bigint }
export const clearingDomain = (chainId: number, verifyingContract: Address) => ({
  name: 'GRIDLOCK ClearingHouse', version: '1', chainId, verifyingContract,
} as const);
type Domain = ReturnType<typeof clearingDomain>;
export const obligationTypedData = (domain: Domain, message: ObligationTerms) => ({
  domain, types: { ObligationTerms: obligationFields }, primaryType: 'ObligationTerms', message,
} as const);
export const attestationTypedData = (domain: Domain, message: SettlementAttestation) => ({
  domain, types: { SettlementAttestation: attestationFields }, primaryType: 'SettlementAttestation', message,
} as const);
export const settlementOperationHash = (domain: Domain, message: BatchTerms) => hashTypedData({
  domain, types: { BatchTerms: batchFields }, primaryType: 'BatchTerms', message,
});
export const makeBatchTerms = (
  batchId: Hash, asset: Address, ids: readonly Hash[], transfers: readonly SettlementTransfer[], expiresAt: bigint,
): BatchTerms => ({
  batchId, asset, expiresAt,
  obligationIdsHash: keccak256(encodeAbiParameters([{ type: 'bytes32[]' }], [ids])),
  transfersHash: keccak256(encodeAbiParameters([{ type: 'tuple[]', components: transferFields }], [transfers])),
});

export const clearingHouseAbi = parseAbi([
  'struct ObligationTerms { bytes32 debtorId; bytes32 creditorId; address debtor; address creditor; address asset; uint96 amount; uint64 createdAt; uint64 dueAt; uint64 validUntil; uint64 nonce; bool nettingConsent; }',
  'struct ObligationRecord { ObligationTerms terms; uint8 state; bytes32 batchId; uint64 reservedUntil; }',
  'struct BatchTerms { bytes32 batchId; address asset; bytes32 obligationIdsHash; bytes32 transfersHash; uint64 expiresAt; }',
  'struct Transfer { address payer; address recipient; uint96 amount; }',
  'struct SettlementAttestation { bytes32 operationHash; uint256 sourceChainId; address sourceAccount; address sourceSink; bytes32 sourceTxHash; uint32 sourceLogIndex; uint64 nonce; uint64 expiresAt; }',
  'struct Reservation { bytes32 operationHash; bytes32 attestationDigest; bytes32 obligationIdsHash; uint64 expiry; uint64 signerEpoch; uint8 state; }',
  'function registerObligation(ObligationTerms terms, bytes debtorSig, bytes creditorSig) returns (bytes32)',
  'function obligationHash(ObligationTerms terms) view returns (bytes32)',
  'function getObligation(bytes32 id) view returns (ObligationRecord)',
  'function getReservation(bytes32 batchId) view returns (Reservation)',
  'function batchHash(BatchTerms terms) view returns (bytes32)',
  'function attestationHash(SettlementAttestation attestation) view returns (bytes32)',
  'function reserveBatch(BatchTerms terms, bytes32[] ids, Transfer[] transfers, SettlementAttestation attestation, bytes signature)',
  'function executeBatch(BatchTerms terms, bytes32[] ids, Transfer[] transfers)',
  'function cancelObligation(bytes32 id, uint64 expiresAt, bytes debtorSig, bytes creditorSig)',
  'function nonceUsed(uint64 nonce) view returns (bool)',
  'function relaySigner() view returns (address)',
  'function associateAsset()',
  'function asset() view returns (address)',
  'function sourceChainId() view returns (uint256)',
  'function sourceAccount() view returns (address)',
  'function sourceSink() view returns (address)',
  'event ObligationRegistered(bytes32 indexed id, address indexed debtor, address indexed creditor)',
  'event ObligationDischarged(bytes32 indexed id, bytes32 indexed batchId)',
  'event BatchReserved(bytes32 indexed batchId, bytes32 indexed operationHash, uint64 nonce, uint64 expiresAt)',
  'event BatchSettled(bytes32 indexed batchId, bytes32 indexed operationHash)',
  'error InsufficientFunds(address wallet)',
]);
export const approvalSinkAbi = parseAbi([
  'function governedAccount() view returns (address)',
  'function clearingHouse() view returns (address)',
  'function router() view returns (address)',
  'function bindDestination(address target)',
  'function approve(uint8 scope, bytes32 operationHash, uint256 destination, address target, uint64 nonce, uint64 expiresAt)',
  'event OperationApproved(uint8 indexed scope, bytes32 indexed operationHash, uint256 destinationChainId, address indexed target, uint64 nonce, uint64 expiresAt)',
  'error UnauthorizedAccount()',
]);
