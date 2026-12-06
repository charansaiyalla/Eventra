import { APP_NAME, formatPaise, type IssuedTicket } from '@eventra/shared';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

export interface PdfTicket {
  ticket: IssuedTicket;
  /** null for tickets that are no longer valid: no scannable code is printed. */
  credential: string | null;
}

function formatWhen(iso: string | null, timezone: string): string {
  if (!iso) return 'Date to be announced';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(iso));
}

/**
 * Renders tickets as an A5 PDF, one per page, in memory. Generated on demand
 * for the owner and streamed; never written to disk or the database.
 */
export async function renderTicketsPdf(tickets: PdfTicket[]): Promise<Buffer> {
  const qrImages = await Promise.all(
    tickets.map((t) =>
      t.credential
        ? QRCode.toBuffer(t.credential, { errorCorrectionLevel: 'M', margin: 1, width: 360 })
        : Promise.resolve(null),
    ),
  );

  const doc = new PDFDocument({
    size: 'A5',
    margin: 36,
    info: { Title: `${APP_NAME} tickets`, Author: APP_NAME },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  tickets.forEach(({ ticket }, index) => {
    if (index > 0) doc.addPage();
    const width = doc.page.width - 72;
    doc.fillColor('#4f46e5').fontSize(10).text(APP_NAME.toUpperCase(), { characterSpacing: 2 });
    doc.moveDown(0.6);
    doc.fillColor('#111827').fontSize(18).text(ticket.event.title, { width });
    doc.moveDown(0.3);
    doc
      .fontSize(10)
      .fillColor('#374151')
      .text(formatWhen(ticket.event.startsAt, ticket.event.timezone), { width });
    const where = [ticket.event.venueName, ticket.event.address].filter(Boolean).join(' · ');
    if (where) doc.text(where, { width });
    doc.moveDown(0.8);

    const qr = qrImages[index];
    const size = 200;
    const x = (doc.page.width - size) / 2;
    if (qr) {
      doc.image(qr, x, doc.y, { width: size, height: size });
      doc.y += size + 8;
    } else {
      const y = doc.y;
      doc.rect(x, y, size, size).lineWidth(1).strokeColor('#d1d5db').stroke();
      doc
        .fillColor('#b91c1c')
        .fontSize(16)
        .text(ticket.status.toUpperCase(), x, y + size / 2 - 10, { width: size, align: 'center' });
      doc.x = 36;
      doc.y = y + size + 8;
    }
    doc
      .fillColor('#111827')
      .fontSize(12)
      .text(ticket.ticketId, 36, doc.y, { width, align: 'center', characterSpacing: 1 });
    doc.moveDown(1);

    const rows: [string, string][] = [
      ['Ticket', ticket.ticketName],
      ['Holder', ticket.holderName],
      ['Booking', ticket.bookingReference],
      ['Price', ticket.price === 0 ? 'Free' : formatPaise(ticket.price, ticket.currency)],
      ['Status', ticket.status],
    ];
    for (const [label, value] of rows) {
      doc.fillColor('#6b7280').fontSize(9).text(label.toUpperCase(), { continued: false });
      doc.fillColor('#111827').fontSize(11).text(value, { width });
      doc.moveDown(0.3);
    }
    doc.moveDown(0.5);
    doc
      .fillColor('#6b7280')
      .fontSize(8)
      .text(
        'Show this code at the entrance. Each code admits one person once. Do not share it: anyone holding the code can use it.',
        { width },
      );
  });

  doc.end();
  return done;
}
