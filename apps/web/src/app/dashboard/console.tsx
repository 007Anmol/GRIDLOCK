'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, CircleCheck, CircleDashed, CircleX, RefreshCw } from 'lucide-react';
import { explorerTransaction } from '@gridlock/shared';
import type { ClearingProposal, Dashboard } from '@gridlock/shared';
import { readDashboard } from '../../lib/api';
import { SignObligation } from './sign-obligation';

const views = ['Overview', 'Agents', 'Obligations', 'Network', 'Clearing', 'Treasury', 'Governance', 'Settlements'] as const;
type View = typeof views[number];
const formatAtoms = (atoms: string) => BigInt(atoms).toLocaleString('en-IN');
const short = (value: string) => value.slice(0, 8) + '…' + value.slice(-6);

function Metrics({ proposal }: { proposal: ClearingProposal }) {
  const deficits = proposal.positions.filter(position => BigInt(position.net) < 0n);
  const requires = deficits.some(position => position.shortfall === null)
    ? 'Unknown' : formatAtoms(deficits.reduce((total, position) => total + BigInt(position.shortfall ?? '0'), 0n).toString());
  const data = [
    ['Gross obligations', formatAtoms(proposal.gross)],
    ['Net settlement', formatAtoms(proposal.net)],
    ['Volume offset', formatAtoms(proposal.offset)],
    ['Initial cash shortfall', requires],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {data.map(([label, value]) => (
        <div key={label} className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
          <dt className="text-xs text-[var(--muted)]">{label}</dt>
          <dd className="mt-2 font-mono text-2xl tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Network({ data, proposal }: { data: Dashboard; proposal: ClearingProposal }) {
  const [wallet, setWallet] = useState<string>();
  const visible = data.obligations.filter(edge => !wallet || edge.debtor === wallet || edge.creditor === wallet);
  const names = new Map(data.participants.map(participant => [participant.wallet, participant.label]));
  return (
    <section className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Obligation network</h2>
        <button onClick={() => setWallet(undefined)} className="text-sm text-[var(--primary)]">Show all</button>
      </div>
      <div className="mt-5 flex flex-wrap gap-2" aria-label="Filter by participant">
        {data.participants.map(agent => (
          <button key={agent.wallet} onClick={() => setWallet(agent.wallet)} aria-pressed={agent.wallet === wallet}
            className="rounded border border-[var(--border)] px-3 py-2 text-sm aria-pressed:border-[var(--primary)] aria-pressed:text-[var(--primary)]">
            {agent.label}
          </button>
        ))}
      </div>
      <ul className="mt-5 divide-y divide-[var(--border)]">
        {visible.map(edge => (
          <li key={edge.id} className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-3 py-3 text-sm">
            <span>{names.get(edge.debtor) ?? short(edge.debtor)}</span>
            <ArrowRight size={15} aria-hidden className="text-[var(--primary)]" />
            <span>{names.get(edge.creditor) ?? short(edge.creditor)}</span>
            <span className="text-right font-mono">{formatAtoms(edge.amount)}
              {proposal.cycleEdgeIds.includes(edge.id) && <span className="ml-2 text-xs text-[var(--muted)]">cycle</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Transfers({ data, proposal }: { data: Dashboard; proposal: ClearingProposal }) {
  const names = new Map(data.participants.map(participant => [participant.wallet, participant.label]));
  return (
    <section className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-5">
      <h2 className="text-lg font-semibold">Net transfers</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">{(proposal.reductionBps / 100).toFixed(2)}% less settlement volume</p>
      {proposal.transfers.length ? <ul className="mt-4 divide-y divide-[var(--border)]">
        {proposal.transfers.map(leg => (
          <li key={leg.payer + leg.recipient} className="flex justify-between gap-4 py-3 text-sm">
            <span>{names.get(leg.payer) ?? short(leg.payer)} → {names.get(leg.recipient) ?? short(leg.recipient)}</span>
            <span className="font-mono">{formatAtoms(leg.amount)}</span>
          </li>
        ))}
      </ul> : <p className="mt-4 text-sm">This proposal clears without a payment leg.</p>}
    </section>
  );
}

function Timeline({ events, testnet }: { events: Dashboard['events']; testnet: boolean }) {
  if (events.length === 0) return <p className="mt-4 text-sm text-[var(--muted)]">No recorded operations.</p>;
  return (
    <ol className="mt-4 divide-y divide-[var(--border)]">
      {events.map((event, index) => {
        const rejected = event.stage === 'REJECTED' || event.stage === 'FUNDING_REQUIRED';
        const Icon = rejected ? CircleX : event.transaction ? CircleCheck : CircleDashed;
        return (
          <li key={event.transaction ?? index} className="flex gap-3 py-3">
            <Icon size={17} aria-hidden className={rejected ? 'mt-0.5 shrink-0 text-amber-300' : 'mt-0.5 shrink-0 text-[var(--primary)]'} />
            <div className="min-w-0">
              <p className="text-sm">{event.message}</p>
              {event.transaction && (testnet
                ? <a className="mt-1 block break-all text-xs text-[var(--primary)] underline" target="_blank" rel="noreferrer"
                  href={explorerTransaction(event.stage === 'AUTHORIZED' || event.stage === 'REJECTED' ? 11155111 : 296, event.transaction)}>{event.transaction}</a>
                : <code className="mt-1 block break-all text-xs text-[var(--muted)]">{event.transaction}</code>)}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function ClearingConsole() {
  const [view, setView] = useState<View>('Overview');
  const [data, setData] = useState<Dashboard>();
  const [failure, setFailure] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void readDashboard(abort.signal).then(value => { if (!abort.signal.aborted) setData(value); })
      .catch(() => { if (!abort.signal.aborted) setFailure(true); });
    return () => abort.abort();
  }, [revision]);
  const refresh = () => { setFailure(false); setData(undefined); setRevision(value => value + 1); };
  const proposal = data?.proposals[0];
  const mode = data?.mode === 'LOCAL_CHAIN' ? 'Anvil · local receipt archive' : data?.mode === 'TESTNET' ? 'Hedera testnet' : 'Illustrative fixture';

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-[var(--primary)]">{mode}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Clearing console</h1>
        </div>
        <button className="flex items-center gap-2 rounded-md border border-[var(--border)] px-3 py-2 text-sm" onClick={refresh}>
          <RefreshCw size={15} aria-hidden /> Refresh
        </button>
      </div>
      {data?.mode === 'LOCAL_CHAIN' && <p className="mt-3 text-sm text-[var(--muted)]">Signed obligations and settlement ran on local Anvil. Governance uses a local approval fixture and funding uses a demo credit mint.</p>}
      {data?.mode === 'FIXTURE' && <p className="mt-3 text-sm text-[var(--muted)]">Illustrative obligations and balances. Transaction evidence appears after a local settlement run.</p>}
      {failure && <p role="alert" className="mt-6 text-amber-200">Could not load the clearing snapshot. Check the API and refresh.</p>}
      {!data && !failure && <p role="status" className="mt-6 text-[var(--muted)]">Loading clearing snapshot…</p>}
      {data && (
        <>
          <nav aria-label="Clearing views" className="my-6 flex flex-wrap gap-1 border-b border-[var(--border)]">
            {views.map(item => <button key={item} aria-pressed={item === view} onClick={() => setView(item)}
              className="border-b-2 border-transparent px-3 py-2 text-sm text-[var(--muted)] aria-pressed:border-[var(--primary)] aria-pressed:text-[var(--foreground)]">{item}</button>)}
          </nav>
          {proposal && (view === 'Overview' || view === 'Clearing') && <Metrics proposal={proposal} />}
          {proposal && view === 'Overview' && <div className="mt-5 grid gap-4 md:grid-cols-[3fr_2fr]">
            <Network data={data} proposal={proposal} /><Transfers data={data} proposal={proposal} />
          </div>}
          {proposal && view === 'Network' && <Network data={data} proposal={proposal} />}
          {proposal && view === 'Clearing' && <div className="mt-5"><Transfers data={data} proposal={proposal} /></div>}
          {!proposal && ['Overview', 'Clearing', 'Network'].includes(view) && <p className="text-[var(--muted)]">No clearing proposal has been recorded.</p>}
          {view === 'Agents' && <ul className="grid gap-3 sm:grid-cols-3">{data.participants.map(agent => (
            <li key={agent.id} className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4">
              <h2 className="font-semibold">{agent.label}</h2>
              <p className="mt-1 text-sm text-[var(--muted)]">{agent.ensName ?? 'ENS identity unverified'}</p>
              <code className="mt-3 block break-all text-xs" title={agent.wallet}>{agent.wallet}</code>
              <p className="mt-3 font-mono text-sm">{agent.balance === null ? 'Balance unavailable' : formatAtoms(agent.balance) + ' atoms'}</p>
            </li>
          ))}</ul>}
          {view === 'Obligations' && <ul className="divide-y divide-[var(--border)]">{data.obligations.map(edge => (
            <li key={edge.id} className="flex flex-wrap justify-between gap-3 py-3 text-sm">
              <span title={edge.id}><code>{short(edge.id)}</code></span>
              <span>{formatAtoms(edge.amount)} atoms · {edge.nettingConsent ? 'Netting consent given' : 'No consent'}</span>
              <span className="font-mono text-[var(--primary)]">{edge.state}</span>
            </li>
          ))}</ul>}
          {view === 'Obligations' && <SignObligation />}
          {view === 'Treasury' && <Timeline testnet={data.mode === 'TESTNET'} events={data.events.filter(event => event.stage === 'FUNDED' || event.stage === 'FUNDING_REQUIRED')} />}
          {view === 'Governance' && <Timeline testnet={data.mode === 'TESTNET'} events={data.events.filter(event => event.stage === 'AUTHORIZED' || event.stage === 'REJECTED')} />}
          {view === 'Settlements' && <Timeline testnet={data.mode === 'TESTNET'} events={data.events} />}
          {view === 'Settlements' && data.audit && <a className="mt-5 block break-all text-sm text-[var(--primary)] underline"
            href={'https://hashscan.io/testnet/topic/' + data.audit.topic} target="_blank" rel="noreferrer">
            HCS audit · topic {data.audit.topic} · sequence {data.audit.sequence}
          </a>}
          {data.deployment && <p className="mt-8 text-xs text-[var(--muted)]">ClearingHouse <code title={data.deployment.clearingHouse}>{short(data.deployment.clearingHouse)}</code> · chain {data.deployment.chainId}</p>}
        </>
      )}
    </div>
  );
}
