import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import Fastify from 'fastify';
import { chains, integrationNames } from '@gridlock/shared';
import type { Config } from './config.js';
import { createDatabase, pingDatabase } from './db.js';
import { readDashboard } from './modules/dashboard.js';

export function createApp(config: Config) {
  const app = Fastify({
    logger: config.NODE_ENV !== 'test' && { redact: ['req.headers.authorization', 'req.headers.cookie'] },
    bodyLimit: 64 * 1024,
    genReqId: () => randomUUID(),
  });
  const pool = config.DATABASE_URL && createDatabase(config.DATABASE_URL);
  if (pool) {
    pool.on('error', () => app.log.warn('PostgreSQL idle connection failed'));
    app.addHook('onClose', () => pool.end());
  }

  void app.register(cors, { origin: config.WEB_ORIGIN, methods: ['GET', 'HEAD'] });
  app.addHook('onRequest', async (request, reply) => { void reply.header('x-request-id', request.id); });
  app.setNotFoundHandler((request, reply) => {
    void reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found', requestId: request.id, retryable: false } });
  });
  app.setErrorHandler((error, request, reply) => {
    const clientError = typeof error === 'object' && error !== null && 'statusCode' in error &&
      typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500;
    const status = clientError ? Number(error.statusCode) : 500;
    if (!clientError) request.log.error({ errorType: error instanceof Error ? error.name : 'Unknown' }, 'Request failed');
    void reply.code(status).send({ error: {
      code: clientError ? 'INVALID_REQUEST' : 'INTERNAL_ERROR',
      message: clientError ? 'Invalid request' : 'Unexpected server error',
      requestId: request.id, retryable: !clientError,
    } });
  });

  const start = Date.now();
  const routeOptions = { schema: { querystring: { type: 'object', maxProperties: 0, additionalProperties: false } } };
  app.get('/health', routeOptions, request => ({
    data: { service: 'gridlock-api', status: 'healthy', environment: config.NODE_ENV,
      timestamp: new Date().toISOString(), uptime: Math.floor((Date.now() - start) / 1000) },
    requestId: request.id,
  }));
  app.get('/api/v1/config/public', routeOptions, request => ({
    data: { appName: 'GRIDLOCK', hederaChainId: chains.hedera, ensChainId: chains.sepolia,
      mode: config.GRIDLOCK_MODE, environment: config.NODE_ENV, executionEnabled: false },
    requestId: request.id,
  }));

  app.get('/api/v1/dashboard', routeOptions, async request => ({
    data: await readDashboard(config.GRIDLOCK_MODE, pool || undefined),
    requestId: request.id,
  }));

  let lastDatabaseVerification: string | null = null;
  app.get('/api/v1/integrations/status', routeOptions, async request => {
    const configured = [Boolean(pool), Boolean(config.HEDERA_RPC_URL && config.HEDERA_MIRROR_URL), Boolean(config.ENS_RPC_URL),
      Boolean(config.BLOXCHAIN_RPC_URL), Boolean((config.GEMINI_API_KEY && config.GEMINI_MODEL) || (config.OPENAI_API_KEY && config.OPENAI_MODEL))];
    const connected = pool && await pingDatabase(pool);
    if (connected) lastDatabaseVerification = new Date().toISOString();
    return {
      data: integrationNames.map((name, index) => ({
        name,
        status: !configured[index] ? 'UNCONFIGURED' : index !== 0 ? 'CONFIGURED' : connected ? 'CONNECTED' : 'DEGRADED',
        lastVerifiedAt: index === 0 ? lastDatabaseVerification : null,
      })),
      requestId: request.id,
    };
  });
  return app;
}
