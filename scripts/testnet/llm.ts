import { runModelProbe } from '../../apps/api/src/integrations/llm/smoke-decision.js';
import { chooseFunding } from '../../apps/api/src/integrations/llm/gemini.js';
import { loadConfig } from '../../apps/api/src/config.js';
import { report, rpcCategory } from './results.js';

const { OPENAI_API_KEY, OPENAI_MODEL, GEMINI_API_KEY, GEMINI_MODEL } = loadConfig();
if (GEMINI_API_KEY && GEMINI_MODEL) {
  try {
    const decision = await chooseFunding({ key: GEMINI_API_KEY, model: GEMINI_MODEL }, {
      shortage: '18', quote: { input: '10000000', minimumOutput: '18' },
    });
    report([{ component: 'Gemini structured decision', status: 'PASS', details: GEMINI_MODEL + ': ' + decision.strategy + '; quote was a fixture' }]);
  } catch (error) {
    report([{ component: 'Gemini structured decision', status: 'FAIL', details: rpcCategory(error) }]);
  }
} else if (!OPENAI_API_KEY || !OPENAI_MODEL) {
  report([{ component: 'Structured model decision', status: 'BLOCKED', details: 'GEMINI_API_KEY and GEMINI_MODEL, or OPENAI_API_KEY and OPENAI_MODEL, are required', nextAction: 'Configure root .env' }]);
} else {
  try {
    const decision = await runModelProbe(OPENAI_API_KEY, OPENAI_MODEL);
    report([{ component: 'OpenAI structured tool call', status: 'PASS', details: `${OPENAI_MODEL}: ${decision.strategy}, shortage ${decision.fundingShortage}; reserve and quote simulated` }]);
  } catch (error) {
    report([{ component: 'OpenAI structured tool call', status: 'FAIL', details: rpcCategory(error), nextAction: 'Verify API access, configured model and structured output support' }]);
  }
}
