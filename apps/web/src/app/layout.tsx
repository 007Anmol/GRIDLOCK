import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Boxes } from 'lucide-react';
import { Button } from '../components/ui/button';
import './globals.css';

export const metadata: Metadata = { title: 'GRIDLOCK · Multilateral clearing', description: 'Reconcile obligations and verify settlements.' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <nav className="site-nav" aria-label="Main navigation">
            <Link href="/" className="wordmark">
              <span className="brand-mark"><Boxes size={19} aria-hidden /></span> GRIDLOCK
            </Link>
            <div className="nav-links">
              <Link href="/#how-it-works" className="nav-desktop">How it works</Link>
              <Link href="/status" className="nav-desktop">System status</Link>
              <Button asChild intent="secondary" className="min-h-9 px-3"><Link href="/login">Sign in <ArrowUpRight size={14} aria-hidden /></Link></Button>
            </div>
          </nav>
        </header>
        <main className="site-main">{children}</main>
      </body>
    </html>
  );
}
