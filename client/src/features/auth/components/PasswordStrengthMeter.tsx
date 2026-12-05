import { PASSWORD_POLICY } from '@eventra/shared';

import { cn } from '@/lib/utils';

import { estimatePasswordStrength } from '../password-strength';

const barColor = ['bg-white/10', 'bg-danger', 'bg-warning', 'bg-success/70', 'bg-success'] as const;

export function PasswordStrengthMeter({ password }: { password: string }) {
  const { score, label } = estimatePasswordStrength(password);
  if (!password) {
    return (
      <p className="text-xs text-muted">
        At least {PASSWORD_POLICY.minLength} characters, with a letter and a number.
      </p>
    );
  }

  return (
    <div className="grid gap-1.5" aria-live="polite">
      <div className="grid grid-cols-4 gap-1" aria-hidden>
        {[1, 2, 3, 4].map((step) => (
          <span
            key={step}
            className={cn(
              'h-1 rounded-full transition-colors',
              step <= score ? barColor[score] : 'bg-white/10',
            )}
          />
        ))}
      </div>
      <p className="text-xs text-muted">
        Password strength: <span className="text-foreground">{label}</span>
      </p>
    </div>
  );
}
