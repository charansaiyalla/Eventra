import { APP_NAME } from '@eventra/shared';

import { escapeHtml, renderLayout, renderText, type RenderedEmail } from './layout.js';

export function invitationTemplate(input: {
  inviterName: string;
  organizationName: string;
  roleName: string;
  url: string;
  expiresInDays: number;
}): RenderedEmail {
  return {
    subject: `${input.inviterName} invited you to join ${input.organizationName} on ${APP_NAME}`,
    html: renderLayout({
      preheader: `Join ${input.organizationName} as ${input.roleName}.`,
      heading: `Join ${input.organizationName}`,
      bodyHtml: `${escapeHtml(input.inviterName)} invited you to join <strong>${escapeHtml(input.organizationName)}</strong> on ${APP_NAME} as <strong>${escapeHtml(input.roleName)}</strong>.`,
      action: { label: 'Accept invitation', url: input.url },
      footnoteHtml: `This invitation expires in ${input.expiresInDays} days and only works for this email address. If you don't have an ${APP_NAME} account yet, you can create one with this address first. If you weren't expecting this, ignore this email.`,
    }),
    text: renderText([
      `${input.inviterName} invited you to join ${input.organizationName} on ${APP_NAME} as ${input.roleName}.`,
      `Accept the invitation: ${input.url}`,
      `This invitation expires in ${input.expiresInDays} days and only works for this email address.`,
    ]),
  };
}
