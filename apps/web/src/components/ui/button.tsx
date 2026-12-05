import type { ComponentProps } from 'react';
import { cva } from 'class-variance-authority';
import { cn } from '../../lib/utils';

export const buttonVariants = cva('inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold transition-colors', {
  variants: { intent: {
    primary: 'bg-[var(--primary)] text-[var(--primary-foreground)] hover:bg-emerald-100',
    secondary: 'border border-[var(--border)] hover:bg-white/10',
  } },
  defaultVariants: { intent: 'primary' },
});

export function Button({ className, ...props }: ComponentProps<'button'>) {
  return <button className={cn(buttonVariants({ intent: 'secondary' }), className)} {...props} />;
}
