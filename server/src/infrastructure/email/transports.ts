import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { Logger } from 'pino';
import { Resend } from 'resend';

import type { EmailMessage, EmailTransport } from './email.types.js';

/** Production transport: Resend HTTP API. */
export class ResendTransport implements EmailTransport {
  readonly name = 'resend';
  private readonly client: Resend;

  constructor(
    apiKey: string,
    private readonly from: string,
  ) {
    this.client = new Resend(apiKey);
  }

  async send(message: EmailMessage): Promise<void> {
    const { error } = await this.client.emails.send(
      {
        from: this.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        tags: [{ name: 'category', value: message.category }],
      },
      { idempotencyKey: message.idempotencyKey },
    );
    if (error) {
      // Resend error names/messages contain no message content or credentials.
      throw new Error(`Resend rejected the email: ${error.name}: ${error.message}`);
    }
  }
}

/**
 * Development transport: writes each email as an HTML file to a local,
 * git-ignored outbox so links can be opened without a mail provider. Tokens
 * end up only in those files, never in logs.
 */
export class OutboxTransport implements EmailTransport {
  readonly name = 'outbox';

  constructor(
    private readonly directory: string,
    private readonly logger: Logger,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const safeKey = message.idempotencyKey.replace(/[^a-z0-9-]+/gi, '_').slice(0, 80);
    const file = path.join(this.directory, `${Date.now()}-${safeKey}.html`);
    const header = `<!-- To: ${message.to} | Subject: ${message.subject} -->\n`;
    await writeFile(file, header + message.html, 'utf8');
    this.logger.info(
      { category: message.category, file },
      'Email written to the development outbox',
    );
  }
}

/** Test transport: keeps messages in memory. */
export class MemoryTransport implements EmailTransport {
  readonly name = 'memory';
  readonly sent: EmailMessage[] = [];
  private failuresRemaining = 0;

  /** Makes the next `count` sends fail (to test failure handling). */
  failNext(count = 1): void {
    this.failuresRemaining = count;
  }

  send(message: EmailMessage): Promise<void> {
    if (this.failuresRemaining > 0) {
      this.failuresRemaining -= 1;
      return Promise.reject(new Error('simulated email failure'));
    }
    this.sent.push(message);
    return Promise.resolve();
  }

  /** Last email sent to an address, for tests that follow links. */
  lastTo(email: string, category?: string): EmailMessage | undefined {
    return [...this.sent]
      .reverse()
      .find((m) => m.to === email && (!category || m.category === category));
  }
}
