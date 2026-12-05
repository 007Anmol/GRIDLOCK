import type { integrationStatus } from '@gridlock/shared';

const style = {
  CONNECTED: 'text-emerald-300',
  CONFIGURED: 'text-amber-200',
  UNCONFIGURED: 'text-[var(--muted)]',
  DEGRADED: 'text-amber-200',
  ERROR: 'text-red-300',
} satisfies Record<(typeof integrationStatus)['options'][number], string>;

export function StatusIndicator({ status }: { status: keyof typeof style }) {
  return <span className={style[status]}>{status.toLowerCase().replace(/^./, letter => letter.toUpperCase())}</span>;
}
