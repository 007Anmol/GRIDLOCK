import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { encodeAbiParameters, keccak256, TransactionReceiptNotFoundError, zeroAddress } from 'viem';
import type { Address, Chain, Hash, Hex, PublicClient, TransactionSerialized } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';

type IntentState = 'PREPARED' | 'SUBMITTED' | 'CONFIRMED' | 'REVERTED';
interface IntentRow { tx_hash: Hash; signed_tx: Hex | null; fingerprint: Hash; state: IntentState }

function seal(payload: Hex, key: Buffer, intent: string): Hex {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(intent));
  const encrypted = Buffer.concat([cipher.update(Buffer.from(payload.slice(2), 'hex')), cipher.final()]);
  return `0x${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('hex')}`;
}

function unseal(payload: Hex, key: Buffer, intent: string): TransactionSerialized {
  const bytes = Buffer.from(payload.slice(2), 'hex');
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(intent));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return `0x${Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('hex')}` as TransactionSerialized;
}

/** Persist the signed identity before broadcasting. Retries only rebroadcast those exact bytes. */
export function createTransactionRunner(
  pool: Pool, client: PublicClient, account: PrivateKeyAccount, storageKey: Hex,
  chain: Chain = hederaTestnet,
) {
  const key = Buffer.from(storageKey.slice(2), 'hex');
  const signer = account.address.toLowerCase();
  const load = 'SELECT tx_hash, signed_tx, fingerprint, state FROM gridlock.transaction_intents WHERE intent_id = $1';
  const saveStatus = (id: string, state: IntentState) => pool.query(
    'UPDATE gridlock.transaction_intents SET state = $2, signed_tx = CASE WHEN $2 IN (\'CONFIRMED\', \'REVERTED\') THEN NULL ELSE signed_tx END, updated_at = now() WHERE intent_id = $1',
    [id, state],
  );
  return async (id: string, to: Address | undefined, data: Hex, value = 0n) => {
    if (await client.getChainId() !== chain.id) throw new Error('Unexpected signing network');
    const fingerprint = keccak256(encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'bytes' }, { type: 'uint256' }],
      [BigInt(chain.id), account.address, to ?? zeroAddress, data, value],
    ));
    const session = await pool.connect();
    let row: IntentRow;
    try {
      await session.query('BEGIN');
      await session.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`gridlock:${chain.id}:${signer}`]);
      const prior = (await session.query<IntentRow>(load, [id])).rows[0];
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new Error('The intent ID is already bound to different transaction terms');
        row = prior;
      } else {
        const inFlight = await session.query(
          "SELECT 1 FROM gridlock.transaction_intents WHERE chain_id = $1 AND signer = $2 AND state IN ('PREPARED', 'SUBMITTED') LIMIT 1", [chain.id, signer],
        );
        if (inFlight.rowCount) throw new Error('Reconcile the earlier transaction for this signer before starting another');
        // The source command validates scope and policy before this call.
        if (to) await client.call({ account: account.address, to, data, value });
        const [nonce, estimate, gasPrice] = await Promise.all([
          client.getTransactionCount({ address: account.address, blockTag: 'pending' }),
          client.estimateGas({ account: account.address, to, data, value }),
          client.getGasPrice(),
        ]);
        const gas = estimate + estimate / 5n;
        if (gas > 10_000_000n || gasPrice > 10_000_000_000_000n) throw new Error('Gas estimate exceeds the testnet transaction cap');
        const signed = await account.signTransaction({ type: 'legacy', chainId: chain.id, nonce, to, data, value, gas, gasPrice });
        row = { tx_hash: keccak256(signed), signed_tx: seal(signed, key, id), fingerprint, state: 'PREPARED' };
        await session.query(
          'INSERT INTO gridlock.transaction_intents(intent_id, chain_id, signer, nonce, fingerprint, tx_hash, state, signed_tx) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
          [id, chain.id, signer, nonce, row.fingerprint, row.tx_hash, row.state, row.signed_tx],
        );
      }
      await session.query('COMMIT');
    } catch (error) {
      await session.query('ROLLBACK');
      throw error;
    } finally {
      session.release();
    }
    const hash = row.tx_hash;
    let receipt;
    try { receipt = await client.getTransactionReceipt({ hash }); }
    catch (error) { if (!(error instanceof TransactionReceiptNotFoundError)) throw error; }
    if (!receipt && row.state === 'PREPARED' && row.signed_tx) {
      const signed = unseal(row.signed_tx, key, id);
      if (keccak256(signed) !== hash) throw new Error('Stored transaction identity does not match signed bytes');
      try { await client.sendRawTransaction({ serializedTransaction: signed }); }
      catch {
        // A timeout or an already-known response can still mean the transaction was accepted.
        throw new Error('Broadcast outcome unknown; reconcile or retry the same intent: ' + hash);
      }
      await pool.query(
        "UPDATE gridlock.transaction_intents SET state = 'SUBMITTED', updated_at = now() WHERE intent_id = $1 AND state = 'PREPARED'", [id],
      );
    }
    receipt ??= await client.waitForTransactionReceipt({ hash, timeout: 25000, checkReplacement: false });
    await saveStatus(id, receipt.status === 'success' ? 'CONFIRMED' : 'REVERTED');
    if (receipt.status !== 'success') throw new Error('Confirmed transaction reverted: ' + hash);
    return receipt;
  };
}
