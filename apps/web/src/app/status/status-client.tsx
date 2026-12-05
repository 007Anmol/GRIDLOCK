'use client';

import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { StatusIndicator } from '../../components/status-indicator';
import { readStatus } from '../../lib/api';

export function DevelopmentStatus() {
  const [attempt, retry] = useState(0);
  const [data, setData] = useState<Awaited<ReturnType<typeof readStatus>> | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void readStatus(controller.signal)
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [attempt]);

  if (error) return <Card className="mt-6"><p role="alert">Backend disconnected. Check that the API is running and reachable.</p><Button className="mt-4" onClick={() => { setError(false); setData(null); retry(attempt + 1); }}>Retry</Button></Card>;
  if (!data) return <p role="status" className="mt-6 text-[var(--muted)]">Checking the backend and integrations…</p>;

  return (
    <dl className="mt-6 grid gap-3 sm:grid-cols-2">
      <Card><dt className="font-semibold">Backend</dt><dd className="mt-2"><StatusIndicator status={data.health.status === 'healthy' ? 'CONNECTED' : 'DEGRADED'} /></dd><dd className="text-sm text-[var(--muted)]">{data.health.environment} · {data.health.uptime}s uptime</dd></Card>
      {data.integrations.map(integration => (
        <Card key={integration.name}>
          <dt className="font-semibold">{integration.name === 'Database' ? 'PostgreSQL' : integration.name}</dt>
          <dd className="mt-2"><StatusIndicator status={integration.status} /></dd>
          {integration.lastVerifiedAt && <dd className="text-sm text-[var(--muted)]">Last verified <time dateTime={integration.lastVerifiedAt}>{integration.lastVerifiedAt}</time></dd>}
        </Card>
      ))}
      {!data.integrations.length && <p className="text-[var(--muted)]">No integrations reported.</p>}
    </dl>
  );
}
