import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={cn('h-12 w-full rounded-lg border border-[var(--border)] bg-black/25 px-3 text-sm shadow-sm outline-none placeholder:text-[var(--muted)] focus:border-[var(--primary)] disabled:opacity-50', className)} {...props} />;
}
