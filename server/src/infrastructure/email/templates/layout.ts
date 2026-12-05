import { APP_NAME } from '@eventra/shared';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Every interpolated value passes through this; names and org names are user input. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

interface LayoutOptions {
  preheader: string;
  heading: string;
  /** Pre-escaped HTML paragraphs. */
  bodyHtml: string;
  action?: { label: string; url: string };
  /** Pre-escaped HTML shown below the button. */
  footnoteHtml?: string;
}

/** Table-based, inline-styled layout for broad email-client support. */
export function renderLayout({
  preheader,
  heading,
  bodyHtml,
  action,
  footnoteHtml,
}: LayoutOptions): string {
  const button = action
    ? `<tr><td style="padding:8px 0 24px"><a href="${escapeHtml(action.url)}" style="display:inline-block;background:#F05232;color:#0b0b0b;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:10px;font-family:Inter,Arial,sans-serif;font-size:15px">${escapeHtml(action.label)}</a></td></tr>
<tr><td style="padding:0 0 24px;font-size:12px;color:#929292;font-family:Inter,Arial,sans-serif">If the button doesn't work, paste this link into your browser:<br><span style="word-break:break-all;color:#F5F2ED">${escapeHtml(action.url)}</span></td></tr>`
    : '';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;background:#090909;color:#F5F2ED">
<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#090909"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#171717;border:1px solid #252525;border-radius:16px">
<tr><td style="padding:32px 32px 8px;font-family:'Space Grotesk',Arial,sans-serif;font-size:18px;font-weight:700;color:#F5F2ED">${APP_NAME}</td></tr>
<tr><td style="padding:8px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="padding:0 0 16px;font-family:'Space Grotesk',Arial,sans-serif;font-size:24px;font-weight:600;color:#F5F2ED">${escapeHtml(heading)}</td></tr>
<tr><td style="padding:0 0 16px;font-family:Inter,Arial,sans-serif;font-size:15px;line-height:1.6;color:#D8D4CE">${bodyHtml}</td></tr>
${button}
${footnoteHtml ? `<tr><td style="padding:0 0 28px;font-family:Inter,Arial,sans-serif;font-size:13px;line-height:1.5;color:#929292">${footnoteHtml}</td></tr>` : ''}
</table></td></tr></table>
<p style="font-family:Inter,Arial,sans-serif;font-size:12px;color:#5c5c5c;margin:20px 0 0">You received this email because of activity on your ${APP_NAME} account.</p>
</td></tr></table></body></html>`;
}

/** Plain-text version: same content, no markup. */
export function renderText(lines: (string | undefined | false)[]): string {
  return (
    lines.filter((line): line is string => typeof line === 'string').join('\n\n') +
    `\n\n— ${APP_NAME}\n`
  );
}
