import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** Plain <select> styled like the inputs: accessible and trivially testable. */
export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
