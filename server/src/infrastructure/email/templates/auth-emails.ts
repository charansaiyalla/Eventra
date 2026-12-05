import { APP_NAME } from '@eventra/shared';

import { escapeHtml, renderLayout, renderText, type RenderedEmail } from './layout.js';

export function verifyEmailTemplate(input: {
  name: string;
  url: string;
  expiresInHours: number;
}): RenderedEmail {
  const subject = `Verify your email for ${APP_NAME}`;
  return {
    subject,
    html: renderLayout({
      preheader: 'Confirm your email address to finish creating your account.',
      heading: 'Confirm your email',
      bodyHtml: `Hi ${escapeHtml(input.name)},<br><br>Confirm that this is your email address to finish setting up your ${APP_NAME} account.`,
      action: { label: 'Verify email address', url: input.url },
      footnoteHtml: `This link expires in ${input.expiresInHours} hours and can be used once. If you didn't create an account, you can ignore this email.`,
    }),
    text: renderText([
      `Hi ${input.name},`,
      `Confirm your email address to finish setting up your ${APP_NAME} account:`,
      input.url,
      `This link expires in ${input.expiresInHours} hours and can be used once. If you didn't create an account, ignore this email.`,
    ]),
  };
}

/** Sent instead of a second account when someone registers with an existing email. */
export function accountExistsTemplate(input: {
  name: string;
  loginUrl: string;
  resetUrl: string;
}): RenderedEmail {
  const subject = `Someone tried to sign up with your email`;
  return {
    subject,
    html: renderLayout({
      preheader: 'You already have an account.',
      heading: 'You already have an account',
      bodyHtml: `Hi ${escapeHtml(input.name)},<br><br>Someone (hopefully you) tried to create a new ${APP_NAME} account with this email address. You already have one, so no new account was created.`,
      action: { label: 'Sign in', url: input.loginUrl },
      footnoteHtml: `Forgot your password? <a href="${escapeHtml(input.resetUrl)}" style="color:#F5F2ED">Reset it here</a>. If this wasn't you, no action is needed.`,
    }),
    text: renderText([
      `Hi ${input.name},`,
      `Someone tried to create a new ${APP_NAME} account with this email address. You already have one, so no new account was created.`,
      `Sign in: ${input.loginUrl}`,
      `Forgot your password? ${input.resetUrl}`,
      `If this wasn't you, no action is needed.`,
    ]),
  };
}

export function passwordResetTemplate(input: {
  name: string;
  url: string;
  expiresInMinutes: number;
}): RenderedEmail {
  const subject = `Reset your ${APP_NAME} password`;
  return {
    subject,
    html: renderLayout({
      preheader: 'Use this link to choose a new password.',
      heading: 'Reset your password',
      bodyHtml: `Hi ${escapeHtml(input.name)},<br><br>We received a request to reset your password. Choose a new one with the button below.`,
      action: { label: 'Choose a new password', url: input.url },
      footnoteHtml: `This link expires in ${input.expiresInMinutes} minutes and can be used once. If you didn't request this, ignore this email; your password won't change.`,
    }),
    text: renderText([
      `Hi ${input.name},`,
      'We received a request to reset your password. Choose a new one here:',
      input.url,
      `This link expires in ${input.expiresInMinutes} minutes and can be used once. If you didn't request this, ignore this email.`,
    ]),
  };
}

export function securityNoticeTemplate(input: {
  name: string;
  title: string;
  message: string;
  resetUrl: string;
}): RenderedEmail {
  return {
    subject: `Security notice: ${input.title}`,
    html: renderLayout({
      preheader: input.message,
      heading: input.title,
      bodyHtml: `Hi ${escapeHtml(input.name)},<br><br>${escapeHtml(input.message)}`,
      footnoteHtml: `If this wasn't you, <a href="${escapeHtml(input.resetUrl)}" style="color:#F5F2ED">reset your password</a> immediately; this signs you out everywhere.`,
    }),
    text: renderText([
      `Hi ${input.name},`,
      input.message,
      `If this wasn't you, reset your password immediately: ${input.resetUrl}`,
    ]),
  };
}
