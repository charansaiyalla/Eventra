import type { EmailDispatcher } from './email.types.js';
import type { RenderedEmail } from './templates/layout.js';

/**
 * Application-facing email API: renders nothing itself, just stamps the
 * recipient, category and idempotency key onto a rendered template.
 */
export class EmailService {
  constructor(private readonly dispatcher: EmailDispatcher) {}

  send(input: {
    to: string;
    email: RenderedEmail;
    category: string;
    idempotencyKey: string;
  }): Promise<void> {
    return this.dispatcher.dispatch({
      to: input.to,
      subject: input.email.subject,
      html: input.email.html,
      text: input.email.text,
      category: input.category,
      idempotencyKey: input.idempotencyKey,
    });
  }
}
