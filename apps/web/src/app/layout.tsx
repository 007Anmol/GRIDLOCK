import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { Network } from 'lucide-react';
import './globals.css';

export const metadata: Metadata = { title: 'GRIDLOCK', description: 'An autonomous clearinghouse for agent economies' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="border-b border-[var(--border)]">
          <nav className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5" aria-label="Main navigation">
            <Link href="/" className="flex items-center gap-3 text-sm font-semibold tracking-widest">
              <Network size={20} aria-hidden className="text-[var(--primary)]" /> GRIDLOCK
            </Link>
            <div className="flex items-center gap-5 text-sm text-[var(--muted)]">
              <Link href="/dashboard" className="hover:text-white">Clearing console</Link>
              <Link href="/status" className="hover:text-white">System status</Link>
            </div>
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-6 py-12 sm:py-20">{children}</main>
      </body>
    </html>
  );
}
