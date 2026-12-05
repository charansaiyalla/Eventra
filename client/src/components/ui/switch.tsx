import { Switch as SwitchPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        'peer inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-border-strong bg-surface-raised p-0.5 transition-colors disabled:opacity-45 data-[state=checked]:border-accent data-[state=checked]:bg-accent',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="size-4.5 rounded-full bg-foreground shadow transition-transform duration-200 data-[state=checked]:translate-x-5 data-[state=checked]:bg-accent-foreground" />
    </SwitchPrimitive.Root>
  );
}
