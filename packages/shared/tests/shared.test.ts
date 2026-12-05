import { describe, expect, it } from 'vitest';
import { addressSchema, amountSchema, chainSchema, explorerTransaction, parseAmount, responseSchema, serializeAmount } from '../src/index.js';

describe('financial serialization', () => {
  it.each(['0', '20', '115792089237316195423570985008687907853269984665640564039457584007913129639935'])('preserves %s', text => {
    expect(serializeAmount(parseAmount(text))).toBe(text);
  });
  it.each(['', '01', '1.0', '-1', '1e9', ' 20 ', (2n ** 256n).toString()])('rejects %s', text => {
    expect(() => parseAmount(text)).toThrow();
    expect(amountSchema.safeParse(text).success).toBe(false);
  });
  it('checks chain, addresses and envelope', () => {
    expect(chainSchema.safeParse(1).success).toBe(false);
    expect(addressSchema.parse('0x' + 'AB'.repeat(20))).toBe('0x' + 'ab'.repeat(20));
    expect(responseSchema(chainSchema).safeParse({ data: 296 }).success).toBe(false);
    expect(responseSchema(chainSchema).parse({ data: 296, requestId: crypto.randomUUID() }).data).toBe(296);
    expect(explorerTransaction(11155111, '0x' + 'ab'.repeat(32))).toContain('sepolia.etherscan.io/tx/');
  });
});
