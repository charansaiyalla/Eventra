/** Password policy shared by the client (instant feedback) and the API (enforcement). */
export const PASSWORD_POLICY = {
  minLength: 10,
  maxLength: 128,
  /** At least one letter and one digit. */
  requiresLetter: true,
  requiresDigit: true,
} as const;

export const NAME_MAX_LENGTH = 80;
export const EMAIL_MAX_LENGTH = 254;
