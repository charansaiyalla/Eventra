import { PASSWORD_POLICY } from '@eventra/shared';

export interface PasswordStrength {
  /** 0 (empty) to 4 (strong). */
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too short' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  meetsPolicy: boolean;
}

const COMMON = /^(password|qwerty|letmein|welcome|admin|eventra|iloveyou)/i;

/**
 * Lightweight strength estimate for instant feedback. The policy itself is
 * enforced by the API; this only nudges people toward longer passphrases.
 */
export function estimatePasswordStrength(password: string): PasswordStrength {
  const meetsPolicy =
    password.length >= PASSWORD_POLICY.minLength &&
    password.length <= PASSWORD_POLICY.maxLength &&
    /\p{L}/u.test(password) &&
    /\p{N}/u.test(password);

  if (password.length < PASSWORD_POLICY.minLength) {
    return { score: password ? 1 : 0, label: 'Too short', meetsPolicy };
  }

  const classes = [/\p{Ll}/u, /\p{Lu}/u, /\p{N}/u, /[^\p{L}\p{N}]/u].filter((pattern) =>
    pattern.test(password),
  ).length;
  let points = classes + (password.length >= 14 ? 1 : 0) + (password.length >= 20 ? 1 : 0);
  if (COMMON.test(password) || /(.)\1{3,}/.test(password)) points -= 2;

  if (!meetsPolicy || points <= 2) return { score: 1, label: 'Weak', meetsPolicy };
  if (points === 3) return { score: 2, label: 'Fair', meetsPolicy };
  if (points === 4) return { score: 3, label: 'Good', meetsPolicy };
  return { score: 4, label: 'Strong', meetsPolicy };
}
