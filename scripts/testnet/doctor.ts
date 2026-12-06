import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { loadConfig } from '../../apps/api/src/config.js';
import { createDatabase, pingDatabase } from '../../apps/api/src/db.js';
import { createEnsClient } from '../../apps/api/src/integrations/ens/probe.js';
import { createHederaClient } from '../../apps/api/src/integrations/hedera/probe.js';
import { report, rpcCategory } from './results.js';
import type { Result } from './results.js';

const config = loadConfig();
const results: Result[] = [];
const add = (component: string, status: Result['status'], details: string, nextAction?: string) => results.push({ component, status, details, nextAction });
add('Node', process.versions.node.startsWith('24.') ? 'PASS' : 'FAIL', process.version, 'Use Node 24 LTS');
add('Environment', 'PASS', config.GRIDLOCK_MODE + ' mode passed schema validation');
for (const path of ['apps/api', 'apps/web', 'packages/shared', 'packages/contracts-sdk']) {
  add(path, existsSync(path + '/package.json') ? 'PASS' : 'FAIL', 'Workspace manifest');
}

for (const tool of ['forge', 'cast', 'anvil']) {
  const outcome = spawnSync(tool, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  add(tool, outcome.status === 0 ? 'PASS' : 'BLOCKED', outcome.stdout?.split('\n')[0]?.trim() || 'Command unavailable');
}

if (!config.DATABASE_URL) add('Database', 'BLOCKED', 'DATABASE_URL missing', 'Populate authorized development PostgreSQL URI');
else {
  const pool = createDatabase(config.DATABASE_URL);
  try {
    const ok = await pingDatabase(pool);
    add('Database', ok ? 'PASS' : 'FAIL', ok ? 'SELECT 1 returned 1' : 'Connection or query failed');
  } finally { await pool.end(); }
}

const readiness = async () => {
  try {
    const health = await fetch('http://127.0.0.1:' + config.PORT + '/health', { signal: AbortSignal.timeout(3500) });
    const payload = await health.json() as { data?: { service?: string; status?: string } };
    const ok = health.ok && payload.data?.service === 'gridlock-api' && payload.data?.status === 'healthy';
    add('Backend', ok ? 'PASS' : 'FAIL', 'HTTP ' + health.status);
  } catch { add('Backend', 'BLOCKED', 'Local server not reachable', 'Start npm run dev:api'); }
};

const probe = async (component: string, url: string | undefined, chain: number, make: typeof createEnsClient | typeof createHederaClient) => {
  if (!url) return add(component, 'BLOCKED', 'RPC URL missing', 'Set the corresponding RPC URL');
  try {
    const reported = await make(url).getChainId();
    add(component, reported === chain ? 'PASS' : 'FAIL', 'RPC chain ID ' + reported);
  } catch (error) { add(component, 'FAIL', rpcCategory(error)); }
};

await Promise.all([
  readiness(),
  probe('Hedera RPC', config.HEDERA_RPC_URL, 296, createHederaClient),
  probe('ENS RPC', config.ENS_RPC_URL, 11155111, createEnsClient),
  probe('Bloxchain RPC', config.BLOXCHAIN_RPC_URL, 11155111, createEnsClient),
]);

add('Hedera account', config.HEDERA_OPERATOR_ID ? 'NOT_RUN' : 'BLOCKED', config.HEDERA_OPERATOR_ID ? 'Configured public ID; run dedicated balance smoke' : 'HEDERA_OPERATOR_ID missing');
add('ENS namespace', config.ENS_PARENT_NAME ? 'NOT_RUN' : 'BLOCKED', 'Authority requires Sepolia namespace probe');
add('Bloxchain SDK', 'NOT_RUN', 'Run npm run smoke:bloxchain to initialize the official SDK wrapper');
const modelConfigured = (config.GEMINI_API_KEY && config.GEMINI_MODEL) || (config.OPENAI_API_KEY && config.OPENAI_MODEL);
add('LLM provider', modelConfigured ? 'NOT_RUN' : 'BLOCKED', 'Run npm run smoke:llm with an authorized provider account');
report(results);
