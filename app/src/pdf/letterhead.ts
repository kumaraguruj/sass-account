import type { jsPDF } from 'jspdf';
import logoDataUrl from '../assets/logo.png?inline';

// The top banner, page footers and text clean-up that every PDF shares.

export const MARGIN = 12;
export const HEAD_STYLES = { fillColor: [15, 61, 58] as [number, number, number], textColor: 255 };

/** The PDF's built-in font has only Western letters. Others would come out as wrong letters, so they become "?". */
export const pdfText = (text: string): string => text
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—−]/g, '-').replace(/…/g, '...').replace(/₹\s*/g, 'Rs. ')
  .replace(/\s+/g, ' ')
  .replace(/[^\x20-\x7e\xa0-\xff]+/g, '?');

/** Fills the top 28 mm of the page. */
export function drawBanner(doc: jsPDF, subject: string, title: string): void {
  const pageW = doc.internal.pageSize.getWidth();
  doc.setFillColor(12, 45, 44);
  doc.rect(0, 0, pageW, 28, 'F');
  const logoSize = 22;
  const titleX = MARGIN + logoSize + 4;
  doc.addImage(logoDataUrl, 'PNG', MARGIN, 3, logoSize, logoSize);
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('Sri Ayyappa Swamy Seva Sangam', titleX, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(204, 251, 241);
  doc.text(`Komaleeswaranpet, Chennai - 600 002  |  ${subject}`, titleX, 17);
  doc.text(title, titleX, 22.5);
  doc.setFontSize(7.5);
  doc.text(`Generated: ${new Date().toLocaleString('en-IN')}`, pageW - MARGIN, 22.5, { align: 'right' });
}

/** Call this last, when all pages exist. */
export function drawFooters(doc: jsPDF, label: string): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(`Sri Ayyappa Swamy Seva Sangam · ${label}`, MARGIN, pageH - 6);
    doc.text(`Page ${i} of ${pageCount}`, pageW - MARGIN, pageH - 6, { align: 'right' });
  }
}
