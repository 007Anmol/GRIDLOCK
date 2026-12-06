import { approvalSinkAbi } from '@gridlock/contracts-sdk';
import { inspectAccount } from '@bloxchain/sdk';
import { isAddressEqual, parseEventLogs } from 'viem';
import type { Address, Hash, PublicClient } from 'viem';

export interface ApprovalExpectation {
  account: Address;
  sink: Address;
  transaction: Hash;
  operationHash: Hash;
  target: Address;
  scope: 1 | 2;
  nonce: bigint;
  expiresAt: bigint;
}

/** Verify the exact successful final Sepolia event before trusting a destination operation. */
export async function verifyGovernedApproval(client: PublicClient, expected: ApprovalExpectation) {
  if (await client.getChainId() !== 11155111) throw new Error('Source RPC must be Sepolia');
  const finalized = await client.getBlock({ blockTag: 'finalized' });
  const [receipt, account, sinkAccount] = await Promise.all([
    client.getTransactionReceipt({ hash: expected.transaction }),
    inspectAccount(client, expected.account),
    client.readContract({ address: expected.sink, abi: approvalSinkAbi, functionName: 'governedAccount', blockNumber: finalized.number }),
  ]);
  if (!account.isAccount || !isAddressEqual(sinkAccount, expected.account)) throw new Error('Unrecognized governed account');
  if (receipt.status !== 'success' || receipt.blockNumber > finalized.number) throw new Error('Approval is not final and successful');
  const [sourceBlock, sourceTransaction] = await Promise.all([
    client.getBlock({ blockNumber: receipt.blockNumber }),
    client.getTransaction({ hash: expected.transaction }),
  ]);
  if (sourceBlock.hash !== receipt.blockHash || sourceTransaction.blockHash !== receipt.blockHash) {
    throw new Error('Approval receipt is not on the canonical finalized chain');
  }
  const matches = parseEventLogs({
    abi: approvalSinkAbi, eventName: 'OperationApproved',
    logs: receipt.logs.filter(log => isAddressEqual(log.address, expected.sink)),
  }).filter(log => log.args.scope === expected.scope
    && log.args.operationHash === expected.operationHash
    && log.args.destinationChainId === 296n
    && isAddressEqual(log.args.target, expected.target)
    && log.args.nonce === expected.nonce
    && log.args.expiresAt === expected.expiresAt);
  if (matches.length !== 1 || expected.expiresAt <= BigInt(Math.floor(Date.now() / 1000))) {
    throw new Error('Missing unique unexpired approval for exact terms');
  }
  return { transaction: receipt.transactionHash, logIndex: matches[0]!.logIndex, finalizedBlock: finalized.number };
}
