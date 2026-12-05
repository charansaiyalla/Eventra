import { Toaster as SonnerToaster } from 'sonner';

/**
 * Themed Sonner host, mounted once in providers. Trigger notifications with
 * `toast.success()`, `toast.error()` etc. from 'sonner'.
 */
export function Toaster() {
  return (
    <SonnerToaster
      theme="dark"
      position="top-right"
      closeButton
      toastOptions={{
        classNames: {
          toast:
            'rounded-card! border! border-border! bg-surface-raised! text-foreground! shadow-overlay! font-sans!',
          description: 'text-muted!',
          success: '[&_[data-icon]]:text-success!',
          error: '[&_[data-icon]]:text-danger!',
        },
      }}
    />
  );
}
