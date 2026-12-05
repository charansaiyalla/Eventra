export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Stable key for this logical email (e.g. `verify-email:<tokenId>`). Used as
   * the queue job ID and the Resend idempotency key, so retries never send twice.
   */
  idempotencyKey: string;
  /** Category for logs/metrics, e.g. "email_verification". Never contains personal data. */
  category: string;
}

/** Sends one email. Throws on failure (retries are the dispatcher's job). */
export interface EmailTransport {
  readonly name: string;
  send(message: EmailMessage): Promise<void>;
}

/**
 * Accepts an email for delivery. Never throws: an email failure must not undo
 * an account operation that has already committed.
 */
export interface EmailDispatcher {
  dispatch(message: EmailMessage): Promise<void>;
  close?(): Promise<void>;
}
