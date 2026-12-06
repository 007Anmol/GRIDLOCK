import { NextResponse } from 'next/server';
import { demoAccount } from '../../../lib/demo-account';
import { createViewerSession, sessionCookie, sessionLifetime } from '../../../lib/demo-session';

export async function POST(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return NextResponse.json({ error: 'Unsupported request.' }, { status: 415 });
  }
  const input: unknown = await request.json().catch(() => null);
  if (!input || typeof input !== 'object'
    || !('email' in input) || !('password' in input)
    || typeof input.email !== 'string' || input.email.trim().toLowerCase() !== demoAccount.email
    || input.password !== demoAccount.password) {
    return NextResponse.json({ error: 'Email or password is incorrect.' }, { status: 401 });
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(sessionCookie, createViewerSession(), {
    httpOnly: true, sameSite: 'lax', secure: new URL(request.url).protocol === 'https:',
    path: '/', maxAge: sessionLifetime,
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.delete(sessionCookie);
  return response;
}
