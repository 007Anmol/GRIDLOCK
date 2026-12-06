import type { ComponentProps } from 'react';
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import { Slot } from '@radix-ui/react-slot';
import { cn } from '../../lib/utils';

export const buttonVariants = cva('inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-45', {
  variants: { intent: {
    primary: 'bg-[var(--primary)] text-[var(--primary-foreground)] hover:bg-[#e5ffb7]',
    secondary: 'border border-[var(--border)] bg-white/5 hover:bg-white/10',
    ghost: 'text-[var(--muted)] hover:bg-white/8 hover:text-white',
  } },
  defaultVariants: { intent: 'primary' },
});

export function Button({ asChild = false, intent = 'secondary', className, ...props }: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : 'button';
  return <Component data-slot="button" className={cn(buttonVariants({ intent }), className)} {...props} />;
}
