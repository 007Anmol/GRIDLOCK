export interface Result {
  component: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT_RUN';
  details: string;
  nextAction?: string;
}

export function report(results: Result[]) {
  if (process.argv.includes('--json')) console.log(JSON.stringify(results, null, 2));
  else console.table(results);
  if (results.some(result => result.status === 'FAIL')) process.exitCode = 1;
  else if (results.some(result => result.status === 'BLOCKED')) process.exitCode = 2;
}

export function checkOption(defaultValue: string) {
  const index = process.argv.indexOf('--check');
  if (index < 0) return defaultValue;
  const check = process.argv[index + 1];
  if (!check || check.startsWith('--')) throw new Error('--check requires a test name');
  return check;
}

export function rpcCategory(error: unknown): string {
  if (!(error instanceof Error)) return 'Unknown provider failure';
  const label = error.name + ' ' + error.message;
  if (/ENOTFOUND|EAI_AGAIN|fetch failed|HttpRequestError|ECONNREFUSED|TimeoutError|ETIMEDOUT/i.test(label)) return 'RPC or network request failed';
  return error.name;
}
