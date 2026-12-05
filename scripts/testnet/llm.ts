import { runModelProbe } from '../../apps/api/src/integrations/llm/smoke-decision.js';
import { loadConfig } from '../../apps/api/src/config.js';
import { report, rpcCategory } from './results.js';

const { OPENAI_API_KEY, OPENAI_MODEL } = loadConfig();
if (!OPENAI_API_KEY || !OPENAI_MODEL) {
  report([{ component: 'OpenAI structured tool call', status: 'BLOCKED', details: 'OPENAI_API_KEY and OPENAI_MODEL required', nextAction: 'Configure root .env' }]);
} else {
  try {
    const decision = await runModelProbe(OPENAI_API_KEY, OPENAI_MODEL);
    report([{ component: 'OpenAI structured tool call', status: 'PASS', details: `${OPENAI_MODEL}: ${decision.strategy}, shortage ${decision.fundingShortage}; reserve and quote simulated` }]);
  } catch (error) {
    report([{ component: 'OpenAI structured tool call', status: 'FAIL', details: rpcCategory(error), nextAction: 'Verify API access, configured model and structured output support' }]);
  }
}
