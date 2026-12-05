import { afterEach, describe, expect, it } from 'vitest';
import { apiErrorSchema, healthSchema, integrationSchema, responseSchema } from '@gridlock/shared';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

const apps: ReturnType<typeof createApp>[] = [];
function testApp(settings: Record<string, string> = {}) {
  const app = createApp(loadConfig({ NODE_ENV: 'test', ...settings }));
  apps.push(app);
  return app;
}
afterEach(async () => { await Promise.all(apps.splice(0).map(app => app.close())); });

describe('foundation API', () => {
  it('checks health, CORS and request correlation', async () => {
    const result = await testApp().inject({ url: '/health', headers: { origin: 'http://localhost:3000' } });
    const payload = responseSchema(healthSchema).parse(result.json());
    expect(result.statusCode).toBe(200);
    expect(result.headers['x-request-id']).toBe(payload.requestId);
    expect(result.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(payload.data.status).toBe('healthy');
  });
  it('exposes approved public settings without credentials and distinguishes configured from connected', async () => {
    const secret = 'redaction-only-fixture-key';
    const app = testApp({ OPENAI_API_KEY: secret, OPENAI_MODEL: 'fixture-model' });
    for (const endpoint of ['/api/v1/config/public', '/api/v1/integrations/status']) {
      const result = await app.inject(endpoint);
      expect(result.statusCode).toBe(200);
      expect(result.body).not.toContain(secret);
      if (endpoint.endsWith('/public')) expect(result.json().data.executionEnabled).toBe(false);
      else {
        const status = responseSchema(integrationSchema.array()).parse(result.json());
        expect(status.data.find(item => item.name === 'LLM')?.status).toBe('CONFIGURED');
        expect(status.data.find(item => item.name === 'ENS')?.status).toBe('UNCONFIGURED');
      }
    }
  });
  it('normalizes validation, 404 and internal errors', async () => {
    const app = testApp();
    app.get('/broken', () => { throw new Error('sensitive stack information'); });
    for (const [url, status] of [['/missing', 404], ['/health?unexpected=1', 400], ['/broken', 500]] as const) {
      const result = await app.inject(url);
      expect(result.statusCode).toBe(status);
      expect(result.body).not.toContain('sensitive');
      expect(apiErrorSchema.safeParse(result.json()).success).toBe(true);
    }
  });
  it('does not permit browser access from an unapproved origin', async () => {
    const response = await testApp().inject({ url: '/health', headers: { origin: 'https://unapproved.invalid' } });
    expect(response.headers['access-control-allow-origin']).not.toBe('https://unapproved.invalid');
  });
});
