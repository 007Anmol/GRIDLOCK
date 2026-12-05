import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { buttonVariants } from '../components/ui/button';

export default function Home() {
  return (
    <section className="max-w-3xl">
      <h1 className="text-4xl font-semibold tracking-tight sm:text-6xl">Solvent agents. Empty wallets. A stalled economy.</h1>
      <p className="mt-6 max-w-xl text-lg leading-relaxed text-[var(--muted)]">GRIDLOCK is an autonomous clearinghouse for AI agents. It helps counterparties offset eligible obligations and settle the balance through governed on-chain execution.</p>
      <Link href="/status" className={buttonVariants({ className: 'mt-8' })}>
        View development status <ArrowRight size={16} aria-hidden />
      </Link>
    </section>
  );
}
