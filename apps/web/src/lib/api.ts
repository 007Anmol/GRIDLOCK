import { apiErrorSchema, dashboardSchema, healthSchema, integrationSchema, responseSchema } from '@gridlock/shared';

interface Schema<T> { parse(input: unknown): T }

async function read<T>(path: string, schema: Schema<T>, signal: AbortSignal): Promise<T> {
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:4000/api/v1').replace(/\/$/, '');
  const url = path === '/health' ? new URL(path, base) : base + path;
  const result = await fetch(url, { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]) });
  const body: unknown = await result.json();
  if (!result.ok) {
    const error = apiErrorSchema.safeParse(body);
    throw new Error(error.success ? error.data.error.message : 'The backend could not complete the request.');
  }
  return schema.parse(body);
}

export async function readStatus(signal: AbortSignal) {
  const [health, integrations] = await Promise.all([
    read('/health', responseSchema(healthSchema), signal),
    read('/integrations/status', responseSchema(integrationSchema.array()), signal),
  ]);
  return { health: health.data, integrations: integrations.data };
}

export async function readDashboard(signal: AbortSignal) {
  const result = await read('/dashboard', responseSchema(dashboardSchema), signal);
  return result.data;
}
