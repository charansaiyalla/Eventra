/**
 * Creates (or resets) a verified local test account. Development only.
 *
 *   pnpm --filter @eventra/server dev:user --email test@example.com [--name "Test User"]
 *
 * A policy-compliant password is generated and written to the git-ignored
 * file `.dev-credentials.txt` (never printed to the console or logs).
 */
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { appConfig } from '../config/app.config.js';
import { loadInfrastructureConfig } from '../config/infrastructure.config.js';
import { MongoDatabase } from '../infrastructure/database/mongo.connection.js';
import { logger } from '../infrastructure/logging/logger.js';
import { hashPassword, passwordSchema } from '../modules/auth/security/password.js';
import { normalizeEmail, UserModel } from '../modules/users/user.model.js';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

/** e.g. "Eventra-9f3c1a7be2d4-Test1": letters + digits, 26 characters. */
function generatePassword(): string {
  return `Eventra-${randomBytes(6).toString('hex')}-Test1`;
}

async function main(): Promise<void> {
  if (appConfig.isProduction) throw new Error('create-dev-user is disabled in production');

  const email = normalizeEmail(arg('email') ?? '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Pass --email <address>');
  const name = arg('name') ?? 'Test User';
  const password = generatePassword();
  passwordSchema.parse(password); // generated passwords always satisfy the real policy

  const database = new MongoDatabase({ config: loadInfrastructureConfig().mongo, logger });
  await database.connect();
  try {
    const passwordHash = await hashPassword(password);
    const existing = await UserModel.exists({ email });
    await UserModel.updateOne(
      { email },
      {
        $set: {
          passwordHash,
          emailVerifiedAt: new Date(),
          status: 'active',
          'security.failedLoginCount': 0,
          'security.lockedUntil': null,
        },
        $setOnInsert: { name, email, termsAcceptedAt: new Date() },
      },
      { upsert: true },
    );

    const file = path.resolve('.dev-credentials.txt');
    await writeFile(
      file,
      `Local development test account (git-ignored; never use in production)\nEmail: ${email}\nPassword: ${password}\n`,
      'utf8',
    );
    logger.info({ email, file, action: existing ? 'reset' : 'created' }, 'Test account ready');
  } finally {
    await database.disconnect();
  }
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Could not create the test account');
  process.exitCode = 1;
});
