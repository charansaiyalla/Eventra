import { Writable } from 'node:stream';

import pino from 'pino';
import { describe, expect, it } from 'vitest';

import { REDACTED_PATHS } from '../../src/infrastructure/logging/logger.js';

describe('log redaction', () => {
  it('never writes secrets, tokens, QR credentials or payment signatures', () => {
    let out = '';
    const sink = new Writable({
      write(chunk: Buffer, _enc, done) {
        out += chunk.toString();
        done();
      },
    });
    const log = pino({ redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' } }, sink);
    log.info(
      {
        req: { headers: { authorization: 'Bearer abc.def', cookie: 'eventra_rt=xyz' } },
        password: 'hunter2-hunter2',
        credential: 'EVT1.secretcredentialvalue',
        scan: { credential: 'EVT1.another', credentialNonce: 'nonce-value' },
        payment: { razorpay_signature: 'sig-value', keySecret: 'rzp-secret' },
        user: { refreshToken: 'refresh-value', apiKey: 'sk-test-key' },
      },
      'request',
    );
    for (const secret of [
      'abc.def',
      'eventra_rt=xyz',
      'hunter2',
      'EVT1.secret',
      'EVT1.another',
      'nonce-value',
      'sig-value',
      'rzp-secret',
      'refresh-value',
      'sk-test-key',
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[REDACTED]');
  });
});
