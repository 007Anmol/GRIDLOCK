import { expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';

it('boots locally without credentials', () => {
  expect(loadConfig({}).PORT).toBe(4000);
  expect(loadConfig({ DATABASE_URL: '' }).DATABASE_URL).toBeUndefined();
});
it('reports bad variable names without reporting supplied credential values', () => {
  expect(() => loadConfig({ PORT: '99999', HEDERA_EXECUTOR_PRIVATE_KEY: 'sensitive-fixture' }))
    .toThrow('Invalid environment variables: PORT, HEDERA_EXECUTOR_PRIVATE_KEY');
  expect(() => loadConfig({ DATABASE_URL: 'mysql://bad.test/db' })).toThrow('DATABASE_URL');
});
