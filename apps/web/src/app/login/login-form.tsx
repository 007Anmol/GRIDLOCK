'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, LockKeyhole } from 'lucide-react';
import { motion, MotionConfig } from 'framer-motion';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { demoAccount } from '../../lib/demo-account';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardHeader } from '../../components/ui/card';

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/demo-session', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (response.ok) { router.replace('/dashboard'); router.refresh(); return; }
      setError(response.status === 401 ? 'Email or password is incorrect.' : 'Sign-in is unavailable. Try again.');
    } catch {
      setError('Sign-in is unavailable. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <motion.div className="login-layout" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
        <section className="login-art">
          <Link href="/" className="flex w-fit items-center gap-2 text-sm text-[#dfcfff]"><ArrowLeft size={15} aria-hidden /> Back to GRIDLOCK</Link>
          <div className="login-rings" aria-hidden="true"><span /><span /><span /></div>
          <div className="login-art-copy"><p>One clear balance.</p><span>Explore the obligations, approvals and receipts that make up a settlement.</span></div>
        </section>
        <Card className="login-card">
          <CardHeader>
            <span className="brand-mark mb-2"><LockKeyhole size={17} aria-hidden /></span>
            <h1 className="text-3xl font-semibold tracking-tight">Sign in to the demo</h1>
            <p className="text-sm leading-relaxed text-[var(--muted)]">Use the public demo account to open the clearing console.</p>
          </CardHeader>
          <form onSubmit={submit} className="mt-7 grid gap-4">
            <label className="grid gap-2 text-sm font-medium">Email
              <Input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" />
            </label>
            <label className="grid gap-2 text-sm font-medium">Password
              <Input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} placeholder="Enter your password" />
            </label>
            {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
            <Button type="submit" intent="primary" className="mt-2" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={16} aria-hidden /></Button>
          </form>
          <div className="demo-credentials">
            <div><span className="block text-xs font-semibold uppercase tracking-wider text-[#d7baff]">Demo account</span><code className="mt-2 block">{demoAccount.email}</code><code className="block">{demoAccount.password}</code></div>
            <Button type="button" intent="secondary" className="min-h-9 px-3" onClick={() => { setEmail(demoAccount.email); setPassword(demoAccount.password); setError(''); }}>Use credentials</Button>
          </div>
        </Card>
      </motion.div>
    </MotionConfig>
  );
}
