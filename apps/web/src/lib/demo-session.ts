import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const sessionCookie = 'gridlock_viewer';
export const sessionLifetime = 8 * 60 * 60;

const globalSecrets = globalThis as typeof globalThis & { gridlockSessionKey?: Buffer };

function signature(expiry: string) {
  const configuredKey = process.env.GRIDLOCK_DEMO_SESSION_SECRET;
  const key = configuredKey || (globalSecrets.gridlockSessionKey ??= randomBytes(32));
  return createHmac('sha256', key).update('viewer:' + expiry).digest('base64url');
}

export function createViewerSession() {
  const expiry = String(Math.floor(Date.now() / 1000) + sessionLifetime);
  return expiry + '.' + signature(expiry);
}

export function isViewerSession(value?: string) {
  const parts = value?.split('.') ?? [];
  const [expiry, mac] = parts;
  if (parts.length !== 2 || !expiry || !/^\d{10}$/.test(expiry) || !mac || !/^[\w-]{43}$/.test(mac) || Number(expiry) <= Date.now() / 1000) return false;
  return timingSafeEqual(Buffer.from(signature(expiry)), Buffer.from(mac));
}
