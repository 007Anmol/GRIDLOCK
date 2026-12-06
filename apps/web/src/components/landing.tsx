'use client';
import { ArrowDownRight, ArrowRight, ArrowUpRight, CircleCheck, Layers3, Route, ShieldCheck } from 'lucide-react';
import { motion, MotionConfig } from 'framer-motion';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Card } from './ui/card';

const OrbitalScene = dynamic(() => import('./orbital-scene').then(module => module.OrbitalScene), { ssr: false });
const features = [
  { title: 'See the full exposure', text: 'Trace who owes whom and spot cycles in the obligation network.', icon: Route },
  { title: 'Settle the difference', text: 'Offset compatible obligations and see the exact amount each participant needs.', icon: Layers3 },
  { title: 'Verify every settlement', text: 'Inspect signed terms, authorization and the receipts behind the final transfers.', icon: ShieldCheck },
];

export function Landing() {
  return (
    <MotionConfig reducedMotion="user">
      <section className="landing-hero">
        <div className="hero-grid" aria-hidden="true" />
        <div className="hero-orbit" aria-hidden="true"><div className="orbital-fallback" /><OrbitalScene /></div>
        <motion.div className="hero-copy" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55 }}>
          <Badge className="border-[#bdaaef40] bg-[#a882ff14] text-[#dfcfff]"><span className="signal-dot" /> Multilateral clearing</Badge>
          <h1 className="hero-title">Settle more.<br /><span>Move less.</span></h1>
          <p className="hero-description">Turn tangled obligations into a clear settlement plan. See what’s owed, net the difference, and verify the result.</p>
          <div className="hero-actions">
            <Button asChild intent="primary" className="min-h-12 px-5"><Link href="/login">Open demo <ArrowRight size={16} aria-hidden /></Link></Button>
            <Button asChild intent="ghost" className="min-h-12"><a href="#how-it-works">How it works <ArrowDownRight size={16} aria-hidden /></a></Button>
          </div>
        </motion.div>
        <motion.div className="hero-ledger" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25, duration: 0.45 }}>
          <div className="ledger-caption"><CircleCheck size={14} aria-hidden /> Reference clearing scenario</div>
          <div className="ledger-values"><div><span>Gross obligations</span><strong>270</strong></div><ArrowRight size={17} aria-hidden /><div><span>Net settlement</span><strong className="text-[var(--primary)]">20</strong></div></div>
        </motion.div>
      </section>
      <section id="how-it-works" className="feature-section" aria-labelledby="feature-title">
        <div className="feature-heading"><h2 id="feature-title">From obligations to settlement</h2><Link href="/login">Explore the console <ArrowUpRight size={15} aria-hidden /></Link></div>
        <div className="feature-grid">
          {features.map(({ title, text, icon: Icon }) => <Card key={title} className="feature-card"><Icon size={22} aria-hidden /><h3>{title}</h3><p>{text}</p></Card>)}
        </div>
      </section>
      <footer className="site-footer"><span>GRIDLOCK</span><Link href="/status">System status <ArrowUpRight size={14} aria-hidden /></Link></footer>
    </MotionConfig>
  );
}
