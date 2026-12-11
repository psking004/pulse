import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { amountInWords } from '@/lib/amountInWords';
import { formatDate } from '@/lib/dates';
import { INDIAN_STATES } from '@/lib/indianStates';
import { formatMoneyPdf } from '@/lib/money';
import type { InvoiceDetail, Profile } from '@/types/domain';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const BOTTOM = 64;
const INK = rgb(0.08, 0.11, 0.16);
const MUTED = rgb(0.36, 0.4, 0.46);
const LINE = rgb(0.82, 0.85, 0.89);
const BAND = rgb(0.95, 0.96, 0.97);
const BRAND = rgb(0.06, 0.36, 0.34);

/** Built-in PDF fonts use WinAnsi; map common typographic characters safely. */
function safeText(value: string): string {
  return value
    .replace(/\u20b9/g, 'Rs. ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\n]/g, ' ');
}

function stateName(code: string | null): string {
  if (!code) return '-';
  return INDIAN_STATES.find((state) => state.code === code)?.name ?? code;
}

function registrationLabel(value: string): string {
  switch (value) {
    case 'regular':
      return 'Registered business';
    case 'composition':
      return 'Composition scheme';
    case 'sez':
      return 'SEZ';
    case 'overseas':
      return 'Overseas';
    default:
      return 'Unregistered';
  }
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const source = safeText(text).trim();
  if (source === '') return [''];
  const lines: string[] = [];
  for (const paragraph of source.split('\n')) {
    const words = paragraph.split(/\s+/);
    let line = '';
    for (const word of words) {
      const next = line === '' ? word : `${line} ${word}`;
      if (font.widthOfTextAtSize(next, size) <= maxWidth) {
        line = next;
        continue;
      }
      if (line !== '') lines.push(line);
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) > maxWidth) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        line = chunk;
      } else {
        line = word;
      }
    }
    lines.push(line);
  }
  return lines.length > 0 ? lines : [''];
}

function drawWrapped(
  page: PDFPage,
  text: string,
  x: number,
  y: number,
  font: PDFFont,
  size: number,
  maxWidth: number,
  lineHeight = size + 2,
): number {
  const lines = wrap(text, font, size, maxWidth);
  for (const line of lines) {
    page.drawText(line, { x, y, size, font, color: INK });
    y -= lineHeight;
  }
  return y;
}

function labelled(
  page: PDFPage,
  label: string,
  value: string,
  x: number,
  y: number,
  labelFont: PDFFont,
  valueFont: PDFFont,
  valueWidth: number,
): number {
  page.drawText(safeText(label), { x, y, size: 7.5, font: labelFont, color: MUTED });
  return drawWrapped(page, value, x, y - 10, valueFont, 8.8, valueWidth, 10.5);
}

interface TableColumn {
  label: string;
  width: number;
  align: 'left' | 'right';
}

const COLUMNS: TableColumn[] = [
  { label: '#', width: 20, align: 'left' },
  { label: 'Description', width: 155, align: 'left' },
  { label: 'HSN/SAC', width: 48, align: 'left' },
  { label: 'Qty', width: 36, align: 'right' },
  { label: 'Rate', width: 54, align: 'right' },
  { label: 'Taxable', width: 64, align: 'right' },
  { label: 'Tax', width: 56, align: 'right' },
  { label: 'Amount', width: 82, align: 'right' },
];

function columnX(index: number): number {
  return MARGIN + COLUMNS.slice(0, index).reduce((sum, column) => sum + column.width, 0);
}

function drawTableHead(page: PDFPage, font: PDFFont, y: number, intra: boolean): number {
  page.drawRectangle({ x: MARGIN, y: y - 6, width: CONTENT_WIDTH, height: 20, color: BAND });
  COLUMNS.forEach((column, index) => {
    const label = column.label === 'Tax' ? (intra ? 'CGST+SGST' : 'IGST') : column.label;
    const x = columnX(index);
    const size = 7;
    const textWidth = font.widthOfTextAtSize(label, size);
    page.drawText(label, {
      x: column.align === 'right' ? x + column.width - 4 - textWidth : x + 2,
      y: y,
      size,
      font,
      color: MUTED,
    });
  });
  return y - 18;
}

function footer(page: PDFPage, font: PDFFont, label: string): void {
  page.drawLine({
    start: { x: MARGIN, y: 42 },
    end: { x: PAGE_WIDTH - MARGIN, y: 42 },
    thickness: 0.5,
    color: LINE,
  });
  page.drawText(safeText(label), { x: MARGIN, y: 30, size: 7, font, color: MUTED });
  page.drawText('PULSE', {
    x: PAGE_WIDTH - MARGIN - 26,
    y: 30,
    size: 7,
    font,
    color: MUTED,
  });
}

/** Build a printable A4 GST invoice PDF. No network or server is involved. */
export async function generateInvoicePdf(invoice: InvoiceDetail, profile: Profile): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const currency = profile.currency;
  const money = (value: number): string => formatMoneyPdf(value, currency);
  const isIntra = invoice.supply_type === 'intra';
  const isVoid = invoice.status === 'void';

  doc.setTitle(`Invoice ${invoice.invoice_number}`);
  doc.setAuthor(profile.business_name || 'PULSE');
  doc.setSubject(`Tax invoice ${invoice.invoice_number}`);

  let page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;

  // Header
  page.drawText('TAX INVOICE', { x: PAGE_WIDTH - MARGIN - 108, y: y - 4, size: 17, font: bold, color: BRAND });
  page.drawText(safeText(profile.business_name || 'Your business'), {
    x: MARGIN,
    y,
    size: 15,
    font: bold,
    color: INK,
  });
  y -= 20;

  const leftYStart = y;
  y = drawWrapped(page, profile.address ?? '', MARGIN, y, regular, 8.5, 285, 10.5);
  const contact = [profile.phone, profile.email].filter(Boolean).join('  |  ');
  if (contact) y = drawWrapped(page, contact, MARGIN, y, regular, 8.5, 285, 10.5);
  if (profile.gstin) {
    y = labelled(page, 'GSTIN', profile.gstin, MARGIN, y, regular, bold, 285);
  }
  y = labelled(page, 'State', stateName(profile.state_code), MARGIN, y, regular, regular, 285);

  let rightY = leftYStart - 24;
  const metaX = PAGE_WIDTH - MARGIN - 205;
  const metaRow = (label: string, value: string): void => {
    page.drawText(safeText(label), { x: metaX, y: rightY, size: 8, font: regular, color: MUTED });
    const text = safeText(value);
    page.drawText(text, {
      x: PAGE_WIDTH - MARGIN - regular.widthOfTextAtSize(text, 8.5),
      y: rightY,
      size: 8.5,
      font: bold,
      color: INK,
    });
    rightY -= 14;
  };
  metaRow('Invoice no.', invoice.invoice_number);
  metaRow('Invoice date', formatDate(invoice.issue_date));
  metaRow('Due date', formatDate(invoice.due_date));
  metaRow('Place of supply', stateName(invoice.place_of_supply ?? invoice.customer?.state_code ?? null));
  metaRow('Supply type', isIntra ? 'Intra-state (CGST + SGST)' : 'Inter-state (IGST)');
  if (!isVoid) metaRow('Status', invoice.balance_due <= 0.005 ? 'Paid' : invoice.amount_paid > 0 ? 'Partially paid' : 'Unpaid');

  y = Math.min(y, rightY) - 10;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_WIDTH - MARGIN, y }, thickness: 1, color: INK });
  y -= 20;

  // Parties
  const half = CONTENT_WIDTH / 2 - 10;
  page.drawText('BILLED TO', { x: MARGIN, y, size: 7, font: bold, color: MUTED });
  page.drawText('SHIPPED TO / SUPPLY', { x: MARGIN + half + 20, y, size: 7, font: bold, color: MUTED });
  y -= 15;
  const leftBottom = drawParty(page, invoice.customer, MARGIN, y, half, regular, bold);
  const customerState = invoice.customer?.state_code ?? invoice.place_of_supply;
  const shipAddress = invoice.customer?.shipping_address ?? invoice.customer?.billing_address ?? '';
  const rightBottom = drawWrapped(page, shipAddress || '-', MARGIN + half + 20, y, regular, 8.5, half, 10.5);
  y = Math.min(leftBottom, rightBottom) - 6;
  y = labelled(
    page,
    'Customer GSTIN',
    invoice.customer?.gstin ?? 'Unregistered',
    MARGIN,
    y,
    regular,
    bold,
    150,
  );
  labelled(page, 'Supply state', stateName(customerState), MARGIN + 220, y + 0, regular, regular, 180);
  y -= 10;

  // Table
  y -= 6;
  y = drawTableHead(page, bold, y, isIntra);

  const taxLabel = (value: number): string => (value === 0 ? '-' : money(value));
  const rowFontSize = 7.8;
  for (const item of invoice.items) {
    const descriptionLines = wrap(item.description, regular, rowFontSize, COLUMNS[1]!.width - 6);
    const rowHeight = Math.max(24, descriptionLines.length * 10 + 12);
    if (y - rowHeight < BOTTOM + 80) {
      footer(page, regular, `Invoice ${invoice.invoice_number} - continued`);
      page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN;
      page.drawText(safeText(`Invoice ${invoice.invoice_number}`), { x: MARGIN, y, size: 10, font: bold });
      y -= 22;
      y = drawTableHead(page, bold, y, isIntra);
    }

    const values = [
      String(item.position + 1),
      '',
      item.hsn_sac ?? '-',
      `${item.quantity}`,
      money(item.unit_price),
      money(item.taxable_value),
      taxLabel(item.cgst_amount + item.sgst_amount + item.igst_amount),
      money(item.line_total),
    ];

    values.forEach((value, index) => {
      if (index === 1) return;
      const column = COLUMNS[index]!;
      const size = index === 0 ? rowFontSize : rowFontSize;
      const text = safeText(value);
      const width = regular.widthOfTextAtSize(text, size);
      page.drawText(text, {
        x: column.align === 'right' ? columnX(index) + column.width - 4 - width : columnX(index) + 2,
        y: y - 9,
        size,
        font: regular,
        color: INK,
      });
    });

    // Description can wrap over several lines.
    descriptionLines.forEach((line, lineIndex) => {
      page.drawText(line, {
        x: columnX(1) + 2,
        y: y - 9 - lineIndex * 9.5,
        size: rowFontSize,
        font: regular,
        color: INK,
      });
    });
    if (item.unit) {
      page.drawText(safeText(item.unit), {
        x: columnX(3) + 2,
        y: y - 18,
        size: 6.5,
        font: regular,
        color: MUTED,
      });
    }

    y -= rowHeight;
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: PAGE_WIDTH - MARGIN, y },
      thickness: 0.4,
      color: LINE,
    });
  }

  // Totals
  if (y < 210) {
    footer(page, regular, `Invoice ${invoice.invoice_number} - totals`);
    page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    y = PAGE_HEIGHT - MARGIN;
  }

  const totalWidth = 225;
  const totalX = PAGE_WIDTH - MARGIN - totalWidth;
  const valueX = PAGE_WIDTH - MARGIN;
  let totalY = y - 16;
  const totalRow = (label: string, value: string, strong = false): void => {
    const font = strong ? bold : regular;
    page.drawText(safeText(label), { x: totalX, y: totalY, size: strong ? 9 : 8.2, font, color: strong ? INK : MUTED });
    const text = safeText(value);
    page.drawText(text, {
      x: valueX - font.widthOfTextAtSize(text, strong ? 9 : 8.2),
      y: totalY,
      size: strong ? 9 : 8.2,
      font,
      color: INK,
    });
    totalY -= strong ? 15 : 13;
  };

  totalRow('Taxable amount', money(invoice.subtotal));
  if (invoice.discount_total > 0) totalRow('Discount included', money(invoice.discount_total));
  if (isIntra) {
    totalRow('CGST', money(invoice.cgst_amount));
    totalRow('SGST', money(invoice.sgst_amount));
  } else {
    totalRow('IGST', money(invoice.igst_amount));
  }
  if (invoice.round_off !== 0) totalRow('Round off', money(invoice.round_off));
  page.drawLine({
    start: { x: totalX, y: totalY + 6 },
    end: { x: valueX, y: totalY + 6 },
    thickness: 0.8,
    color: INK,
  });
  totalRow('Total', money(invoice.total_amount), true);
  if (invoice.amount_paid > 0) totalRow('Amount paid', money(invoice.amount_paid));
  if (invoice.credited_amount > 0) totalRow('Credit notes', money(invoice.credited_amount));
  totalRow('Balance due', money(invoice.balance_due), true);

  // Amount in words, bank and terms on the left.
  let leftY2 = y - 16;
  page.drawText('Amount in words', { x: MARGIN, y: leftY2, size: 7, font: bold, color: MUTED });
  leftY2 -= 11;
  leftY2 = drawWrapped(page, amountInWords(invoice.total_amount, currency), MARGIN, leftY2, regular, 8, 280, 10);
  if (profile.bank_details) {
    leftY2 -= 6;
    page.drawText('Payment details', { x: MARGIN, y: leftY2, size: 7, font: bold, color: MUTED });
    leftY2 -= 11;
    leftY2 = drawWrapped(page, profile.bank_details, MARGIN, leftY2, regular, 7.8, 280, 9.5);
  }
  if (profile.upi_id) {
    leftY2 -= 2;
    leftY2 = drawWrapped(page, `UPI: ${profile.upi_id}`, MARGIN, leftY2, regular, 7.8, 280, 9.5);
  }

  let footerY = Math.min(totalY, leftY2) - 12;
  if (invoice.notes) {
    page.drawText('Notes', { x: MARGIN, y: footerY, size: 7, font: bold, color: MUTED });
    footerY -= 11;
    footerY = drawWrapped(page, invoice.notes, MARGIN, footerY, regular, 7.8, CONTENT_WIDTH, 9.5);
  }
  if (profile.invoice_terms) {
    footerY -= 6;
    page.drawText('Terms', { x: MARGIN, y: footerY, size: 7, font: bold, color: MUTED });
    footerY -= 11;
    drawWrapped(page, profile.invoice_terms, MARGIN, footerY, regular, 7.8, CONTENT_WIDTH, 9.5);
  }

  if (isVoid) {
    page.drawText('VOID', {
      x: PAGE_WIDTH / 2 - 70,
      y: PAGE_HEIGHT / 2,
      size: 80,
      font: bold,
      color: rgb(0.85, 0.15, 0.15),
      opacity: 0.18,
      rotate: degrees(30),
    });
  }

  footer(page, regular, `Computer-generated tax invoice ${invoice.invoice_number}${invoice.customer?.name ? ` for ${invoice.customer.name}` : ''}`);

  return doc.save();
}

function drawParty(
  page: PDFPage,
  customer: InvoiceDetail['customer'],
  x: number,
  y: number,
  width: number,
  regular: PDFFont,
  bold: PDFFont,
): number {
  let cursor = y;
  cursor = drawWrapped(page, customer?.name ?? 'Customer', x, cursor, bold, 9.5, width, 11.5);
  cursor = drawWrapped(page, customer?.billing_address ?? '-', x, cursor, regular, 8.3, width, 10);
  if (customer?.gstin) cursor = drawWrapped(page, `GSTIN: ${customer.gstin}`, x, cursor, regular, 8, width, 9.5);
  cursor = drawWrapped(
    page,
    `${registrationLabel(customer?.registration_type ?? 'unregistered')}  |  ${stateName(customer?.state_code ?? null)}`,
    x,
    cursor,
    regular,
    7.6,
    width,
    9,
  );
  if (customer?.phone || customer?.email) {
    cursor = drawWrapped(
      page,
      [customer?.phone, customer?.email].filter(Boolean).join('  |  '),
      x,
      cursor,
      regular,
      7.6,
      width,
      9,
    );
  }
  return cursor;
}

/** Trigger a browser download of the generated PDF. */
export async function downloadInvoicePdf(invoice: InvoiceDetail, profile: Profile): Promise<void> {
  const bytes = await generateInvoicePdf(invoice, profile);
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${invoice.invoice_number.replace(/[^\w.-]+/g, '-')}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
