import { APP_NAME } from '@eventra/shared';

import { escapeHtml, renderLayout, renderText, type RenderedEmail } from './layout.js';

export function confirmEmailChangeTemplate(input: {
  name: string;
  newEmail: string;
  url: string;
  expiresInMinutes: number;
}): RenderedEmail {
  return {
    subject: `Confirm your new ${APP_NAME} email address`,
    html: renderLayout({
      preheader: 'Confirm this address to finish changing your email.',
      heading: 'Confirm your new email',
      bodyHtml: `Hi ${escapeHtml(input.name)},<br><br>You asked to change the email on your ${APP_NAME} account to <strong>${escapeHtml(input.newEmail)}</strong>. Confirm it with the button below.`,
      action: { label: 'Confirm new email', url: input.url },
      footnoteHtml: `This link expires in ${input.expiresInMinutes} minutes and can be used once. If you didn't ask for this, ignore this email.`,
    }),
    text: renderText([
      `Hi ${input.name},`,
      `You asked to change the email on your ${APP_NAME} account to ${input.newEmail}. Confirm it here:`,
      input.url,
      `This link expires in ${input.expiresInMinutes} minutes. If you didn't ask for this, ignore this email.`,
    ]),
  };
}

export function deletionRequestedTemplate(input: {
  name: string;
  scheduledFor: Date;
}): RenderedEmail {
  const date = input.scheduledFor.toUTCString().slice(5, 16);
  return {
    subject: `Your ${APP_NAME} account deletion request`,
    html: renderLayout({
      preheader: 'Your account has been deactivated and is scheduled for deletion.',
      heading: 'Account deletion requested',
      bodyHtml: `Hi ${escapeHtml(input.name)},<br><br>Your account is deactivated and you've been signed out everywhere. Your personal data will be removed on <strong>${escapeHtml(date)}</strong>. Records we're legally required to keep (such as completed payments) are retained without your personal details.`,
      footnoteHtml: `Changed your mind or didn't request this? Contact support before ${escapeHtml(date)} and we'll restore your account.`,
    }),
    text: renderText([
      `Hi ${input.name},`,
      `Your account is deactivated and you've been signed out everywhere. Your personal data will be removed on ${date}.`,
      'Records we are legally required to keep (such as completed payments) are retained without your personal details.',
      `Changed your mind or didn't request this? Contact support before ${date}.`,
    ]),
  };
}
