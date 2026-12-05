import { expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { isSmokeAuthorizationCurrent, smokeAuthorizationHash, smokeOperationPayload } from '../src/index.js';

const sender = '0x' + '11'.repeat(20);
const recipient = '0x' + '22'.repeat(20);
const destination = '0x' + '33'.repeat(20);
const sample = {
  sourceChain: 11155111, account: sender, destinationChain: 296, destination,
  operationType: keccak256(toHex('SETTLE')), payload: smokeOperationPayload(recipient, '20'),
  nonce: 1n, expiry: 12345n,
};

it('is deterministic and binds every security-critical field', () => {
  const digest = smokeAuthorizationHash(sample);
  expect(smokeAuthorizationHash({ ...sample })).toBe(digest);
  for (const override of [
    { sourceChain: 296 }, { account: recipient }, { destinationChain: 11155111 },
    { destination: sender }, { operationType: keccak256(toHex('SWAP')) },
    { payload: smokeOperationPayload(recipient, '21') }, { payload: smokeOperationPayload(sender, '20') },
    { nonce: 2n }, { expiry: 12346n },
  ]) expect(smokeAuthorizationHash({ ...sample, ...override })).not.toBe(digest);
});

it('rejects expired authorization at the exact deadline', () => {
  expect(isSmokeAuthorizationCurrent(sample, 12344n)).toBe(true);
  expect(isSmokeAuthorizationCurrent(sample, 12345n)).toBe(false);
});
