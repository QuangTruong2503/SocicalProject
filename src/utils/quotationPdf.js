import dayjs from 'dayjs';
import { getQuotationCompany } from '../data/quotationCompany.js';
import { formatCurrency } from './numberFormat.js';
import { buildSummaryRows, fileSlug, itemVatRate, TERM_LABELS } from './quotation.js';
import { DEFAULT_STAMP_POSITION } from './quotationAssets.js';

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const MARGIN = 14;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const FONT_REGULAR = '/fonts/NotoSans-Regular.ttf';
const FONT_BOLD = '/fonts/NotoSans-Bold.ttf';

const COLOR_TEXT_DARK = [17, 24, 39];
const COLOR_TEXT_BODY = [55, 65, 81];
const COLOR_TEXT_MUTED = [107, 114, 128];

const arrayBufferToBase64 = (buffer) => {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
};

async function loadAsset(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Không thể tải tài nguyên PDF: ${url}`);
  return response.arrayBuffer();
}

async function loadImageAsDataUrl(url) {
  const buffer = await loadAsset(url);
  const type = url.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
  return `data:${type};base64,${arrayBufferToBase64(buffer)}`;
}

function loadImageSize(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error('Không thể đọc kích thước ảnh dấu mộc.'));
    image.src = dataUrl;
  });
}

function computeValidUntil(quotation) {
  const match = String(quotation.terms?.validity || '').match(/(\d+)\s*ngày/i);
  if (!match || !dayjs(quotation.quotation_date).isValid()) return null;
  const days = Number(match[1]);
  return { date: dayjs(quotation.quotation_date).add(days, 'day').format('DD/MM/YYYY'), days };
}

function drawWrappedText(pdf, text, x, y, width, options = {}) {
  const { font = 'normal', size = 9, lineHeight = 4.2, align = 'left', color = COLOR_TEXT_DARK } = options;
  pdf.setFont('NotoSans', font);
  pdf.setFontSize(size);
  pdf.setTextColor(...color);
  const lines = pdf.splitTextToSize(String(text ?? ''), width);
  pdf.text(lines, x, y, { align, baseline: 'top' });
  return Math.max(1, lines.length) * lineHeight;
}

const formatSignedCurrency = (value) => (value < 0 ? `-${formatCurrency(Math.abs(value))}` : formatCurrency(value));

/**
 * Where to draw the stamp (mm, centre point) so it lands where it was dragged in the preview.
 * The preview stores x/y as % of the signature row (default x 78%, y 60%); the default maps to
 * the centre of the right signature column. The stamp is kept inside the page margins and
 * above the footer bars.
 */
export function computePdfStampPlacement({ stampPosition, stampWidth, stampHeight, defaultCenterX, defaultCenterY }) {
  const sigRowWidth = CONTENT_WIDTH;
  const sigBlockHeight = 42;
  const x = Number(stampPosition?.x ?? DEFAULT_STAMP_POSITION.x);
  const y = Number(stampPosition?.y ?? DEFAULT_STAMP_POSITION.y);
  const offsetX = ((Number.isFinite(x) ? x : DEFAULT_STAMP_POSITION.x) - DEFAULT_STAMP_POSITION.x) / 100 * sigRowWidth;
  const offsetY = ((Number.isFinite(y) ? y : DEFAULT_STAMP_POSITION.y) - DEFAULT_STAMP_POSITION.y) / 100 * sigBlockHeight;
  const centerX = Math.min(PAGE_WIDTH - MARGIN - stampWidth / 2, Math.max(MARGIN + stampWidth / 2, defaultCenterX + offsetX));
  const centerY = Math.min(PAGE_HEIGHT - 18 - stampHeight / 2, Math.max(MARGIN + stampHeight / 2, defaultCenterY + offsetY));
  return { x: centerX - stampWidth / 2, y: centerY - stampHeight / 2, centerX, centerY };
}

function addPage(pdf) {
  pdf.addPage();
  return MARGIN;
}

function ensureSpace(pdf, y, height, bottomReserve = MARGIN) {
  return y + height <= PAGE_HEIGHT - bottomReserve ? y : addPage(pdf);
}

function drawRoundedBorder(pdf, x, y, width, height, color, radius = 2) {
  pdf.setDrawColor(...color);
  pdf.setLineWidth(0.25);
  pdf.roundedRect(x, y, width, height, radius, radius, 'S');
}

function measureCardRows(pdf, rows, valueWidth, fontSize = 7.4, lineHeight = 3.3, minHeight = 4.1) {
  pdf.setFont('NotoSans', 'bold');
  pdf.setFontSize(fontSize);
  return rows.map(([label, value]) => {
    const lines = pdf.splitTextToSize(String(value ?? ''), valueWidth);
    const height = Math.max(minHeight, Math.max(1, lines.length) * lineHeight + 0.9);
    return { label, value, lines, height };
  });
}

function drawTableRow(pdf, y, cells, widths, theme, options = {}) {
  const { header = false, product = false, height } = options;
  const rowHeightValue = height ?? Math.max(7.6, ...cells.map((value, index) => {
    const lines = String(value ?? '').split('\n');
    pdf.setFont('NotoSans', header ? 'bold' : (product && index === 1 ? 'bold' : 'normal'));
    pdf.setFontSize(header ? 7.2 : 7.9);
    const count = lines.reduce((total, line) => total + Math.max(1, pdf.splitTextToSize(line, widths[index] - 3).length), 0);
    return 3.4 + count * (product && index === 1 ? 3.8 : 3.6);
  }));
  let x = MARGIN;
  if (header) {
    pdf.setFillColor(...theme.primary);
    pdf.rect(x, y, CONTENT_WIDTH, rowHeightValue, 'F');
  }
  cells.forEach((value, index) => {
    const width = widths[index];
    pdf.setDrawColor(...theme.rowBorder);
    pdf.setLineWidth(0.2);
    pdf.rect(x, y, width, rowHeightValue);
    const centered = index !== 1;
    const textX = centered ? x + width / 2 : x + 2;
    const textColor = header ? [255, 255, 255] : COLOR_TEXT_DARK;
    if (product && index === 1 && !header) {
      const [name, ...description] = String(value ?? '').split('\n');
      let textY = y + 1.8;
      textY += drawWrappedText(pdf, name, textX, textY, width - 4, { font: 'bold', size: 7.9, lineHeight: 3.6, color: COLOR_TEXT_DARK });
      if (description.length) {
        drawWrappedText(pdf, description.join('\n'), textX, textY + 0.3, width - 4, { size: 7.2, lineHeight: 3.4, color: COLOR_TEXT_BODY });
      }
    } else {
      const isTwoLine = String(value).includes('\n');
      const cellY = header ? y + (rowHeightValue - (isTwoLine ? 6.4 : 3.2)) / 2 : y + 2.1;
      drawWrappedText(pdf, value, textX, cellY, width - 2.6, {
        font: header ? 'bold' : 'normal', size: header ? 7.2 : 7.9, lineHeight: 3.4,
        align: centered ? 'center' : 'left', color: textColor,
      });
    }
    x += width;
  });
  return y + rowHeightValue;
}

export async function exportQuotationToPdf(quotation, summary, stamp, stampPosition, companyCode = quotation?.company_code || 'minh_triet') {
  const company = getQuotationCompany(companyCode);
  const theme = company.pdfTheme;
  const assetJobs = [import('jspdf'), loadAsset(FONT_REGULAR), loadAsset(FONT_BOLD), loadImageAsDataUrl(company.logo)];
  const [{ jsPDF }, regularFont, boldFont, logoData] = await Promise.all(assetJobs);
  let logoAspect = 1;
  try {
    const logoSize = await loadImageSize(logoData);
    if (logoSize.width && logoSize.height) logoAspect = logoSize.width / logoSize.height;
  } catch {
    logoAspect = 1;
  }
  let stampData = null;
  let stampAspect = 1;
  if (stamp?.url) {
    try {
      const blob = await (await fetch(stamp.url)).blob();
      stampData = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Không thể đọc ảnh dấu mộc.'));
        reader.readAsDataURL(blob);
      });
      const { width, height } = await loadImageSize(stampData);
      if (width && height) stampAspect = width / height;
    } catch {
      stampData = null;
    }
  }

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  pdf.addFileToVFS('NotoSans-Regular.ttf', arrayBufferToBase64(regularFont));
  pdf.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
  pdf.addFileToVFS('NotoSans-Bold.ttf', arrayBufferToBase64(boldFont));
  pdf.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');
  pdf.setFont('NotoSans', 'normal');

  // Header: logo + company block + tagline pill
  const logoBox = 18;
  const logoW = logoAspect >= 1 ? logoBox : logoBox * logoAspect;
  const logoH = logoAspect >= 1 ? logoBox / logoAspect : logoBox;
  pdf.addImage(logoData, 'PNG', MARGIN, 11.5 + (logoBox - logoH) / 2, logoW, logoH, undefined, 'FAST');

  const companyX = 35.5;
  const companyW = 98;
  drawWrappedText(pdf, company.name, companyX, 12.2, companyW, { font: 'bold', size: 11.8, lineHeight: 4.7, color: theme.primaryDark });
  drawWrappedText(pdf, company.address, companyX, 17.8, companyW, { size: 7.4, lineHeight: 3.4, color: COLOR_TEXT_BODY });
  drawWrappedText(pdf, `MST: ${company.taxCode}   |   Điện thoại: ${company.phone}`, companyX, 21.6, companyW, { size: 7.4, lineHeight: 3.4, color: COLOR_TEXT_BODY });
  drawWrappedText(pdf, `Email: ${company.email}`, companyX, 25.4, companyW, { size: 7.4, lineHeight: 3.4, color: COLOR_TEXT_BODY });

  const taglineWidth = 58;
  const taglineX = PAGE_WIDTH - MARGIN - taglineWidth;
  const taglineHeight = 16.5;
  pdf.setFillColor(...theme.tint);
  pdf.roundedRect(taglineX, 12, taglineWidth, taglineHeight, 2, 2, 'F');
  pdf.setDrawColor(...theme.border);
  pdf.setLineWidth(0.2);
  pdf.roundedRect(taglineX, 12, taglineWidth, taglineHeight, 2, 2, 'S');
  const taglineLines = company.tagline.split('\n');
  taglineLines.forEach((line, index) => {
    pdf.setFont('NotoSans', 'bold');
    pdf.setFontSize(7.1);
    pdf.setTextColor(...theme.primaryDark);
    pdf.text(line, taglineX + taglineWidth / 2, 12 + 6.2 + index * 4.2, { align: 'center', baseline: 'middle' });
  });

  pdf.setDrawColor(...theme.divider);
  pdf.setLineWidth(0.35);
  pdf.line(MARGIN, 31.5, PAGE_WIDTH - MARGIN, 31.5);

  // Title row: BÁO GIÁ + subtitle, meta panel
  let y = 36.5;
  drawWrappedText(pdf, 'BÁO GIÁ', MARGIN, y, 100, { font: 'bold', size: 22, lineHeight: 8, color: COLOR_TEXT_DARK });
  drawWrappedText(
    pdf,
    'Cảm ơn Quý khách đã quan tâm đến sản phẩm của chúng tôi.\nChúng tôi xin trân trọng gửi đến Quý khách bảng báo giá chi tiết như sau:',
    MARGIN, y + 9.5, 112, { size: 7.5, lineHeight: 3.7, color: COLOR_TEXT_BODY },
  );

  const metaWidth = 62;
  const metaX = PAGE_WIDTH - MARGIN - metaWidth;
  const metaHeight = 20;
  drawRoundedBorder(pdf, metaX, y, metaWidth, metaHeight, theme.border);
  const validUntil = computeValidUntil(quotation);
  const quotationDate = dayjs(quotation.quotation_date);
  const quotationDateText = quotationDate.isValid() ? quotationDate.format('DD/MM/YYYY') : '—';
  const quotationNumber = quotation.quotation_no || 'BẢN NHÁP';
  const metaRows = [
    ['Số báo giá', quotationNumber],
    ['Ngày báo giá', quotationDateText],
    ['Hiệu lực đến', validUntil ? `${validUntil.date} (${validUntil.days} ngày)` : (quotation.terms?.validity || '—')],
  ];
  metaRows.forEach(([label, value], index) => {
    const rowY = y + 2.5 + index * 6.3;
    drawWrappedText(pdf, label, metaX + 3, rowY, 24, { size: 7.3, color: COLOR_TEXT_MUTED });
    drawWrappedText(pdf, value, metaX + metaWidth - 3, rowY, 36, { font: 'bold', size: 7.3, align: 'right', color: theme.primaryDark });
    if (index < metaRows.length - 1) {
      pdf.setDrawColor(...theme.divider);
      pdf.setLineWidth(0.15);
      pdf.line(metaX + 2.5, rowY + 4.9, metaX + metaWidth - 2.5, rowY + 4.9);
    }
  });
  y += metaHeight + 5;

  // Two info cards with dynamic row heights so long names/addresses never overlap
  const cardGap = 5.5;
  const cardWidth = (CONTENT_WIDTH - cardGap) / 2;
  const cardHeaderHeight = 6.2;
  const labelWidth = 25;
  const valueOffset = 28;
  const valueWidth = cardWidth - 31;

  const customerRows = measureCardRows(pdf, [
    ['Tên công ty', quotation.customer_name || '—'],
    ['Mã số thuế', quotation.tax_code || '—'],
    ['Địa chỉ', quotation.address || '—'],
    ['Người liên hệ', quotation.contact_name || 'Anh/Chị mua hàng'],
    ['Điện thoại', quotation.phone || '—'],
    ['Email', quotation.email || '—'],
  ], valueWidth, 7.3, 3.3, 4.1);
  const quoteRows = measureCardRows(pdf, [
    ['Người lập', quotation.prepared_by_name || '—'],
    ['Điện thoại', quotation.prepared_by_phone || '—'],
    ...(quotation.prepared_by_email ? [['Email', quotation.prepared_by_email]] : []),
    ['Ngày báo giá', quotationDateText],
    ['Số báo giá', quotationNumber],
  ], valueWidth, 7.3, 3.3, 4.1);
  const leftHeight = customerRows.reduce((sum, r) => sum + r.height, 0);
  const rightHeight = quoteRows.reduce((sum, r) => sum + r.height, 0);
  const cardHeight = cardHeaderHeight + Math.max(leftHeight, rightHeight) + 2.8;

  y = ensureSpace(pdf, y, cardHeight);
  [
    { x: MARGIN, title: 'THÔNG TIN KHÁCH HÀNG', rows: customerRows },
    { x: MARGIN + cardWidth + cardGap, title: 'THÔNG TIN BÁO GIÁ', rows: quoteRows },
  ].forEach(({ x, title, rows }) => {
    drawRoundedBorder(pdf, x, y, cardWidth, cardHeight, theme.border);
    pdf.setFillColor(...theme.primary);
    pdf.rect(x + 0.25, y + 0.25, cardWidth - 0.5, cardHeaderHeight - 0.25, 'F');
    drawWrappedText(pdf, title, x + 3, y + 1.65, cardWidth - 6, { font: 'bold', size: 7.8, color: [255, 255, 255] });
    let rowY = y + cardHeaderHeight + 1.8;
    rows.forEach((row) => {
      drawWrappedText(pdf, row.label, x + 3, rowY, labelWidth, { size: 7.3, lineHeight: 3.3, color: COLOR_TEXT_MUTED });
      pdf.setFont('NotoSans', 'bold');
      pdf.setFontSize(7.3);
      pdf.setTextColor(...COLOR_TEXT_DARK);
      pdf.text(row.lines, x + valueOffset, rowY, { baseline: 'top' });
      rowY += row.height;
    });
  });
  y += cardHeight + 5;

  // Product table
  const perItemVat = summary.vatMode === 'per_item';
  const widths = perItemVat ? [8, 56, 21, 14, 12, 27, 13, 31] : [8, 65, 23, 15, 13, 29, 29];
  const headers = perItemVat
    ? ['STT', 'MÔ TẢ SẢN PHẨM', 'THƯƠNG HIỆU', 'SỐ\nLƯỢNG', 'ĐVT', 'ĐƠN GIÁ\n(VND)', 'VAT', 'THÀNH TIỀN\n(VND)']
    : ['STT', 'MÔ TẢ SẢN PHẨM', 'THƯƠNG HIỆU', 'SỐ\nLƯỢNG', 'ĐVT', 'ĐƠN GIÁ\n(VND)', 'THÀNH TIỀN\n(VND)'];
  y = ensureSpace(pdf, y, 14, 22);
  y = drawTableRow(pdf, y, headers, widths, theme, { header: true, height: 9.2 });

  for (const [index, item] of (quotation.items || []).entries()) {
    const name = item.product_name || item.description || '';
    const desc = item.product_name ? (item.description || '') : '';
    const productText = [name, desc].filter(Boolean).join('\n');
    const cells = [
      String(index + 1), productText, item.brand || '', String(item.quantity), item.unit || '',
      formatCurrency(item.unit_price),
      ...(perItemVat ? [`${itemVatRate(item)}%`] : []),
      formatCurrency(Number(item.quantity) * Number(item.unit_price)),
    ];
    const nameLines = pdf.setFont('NotoSans', 'bold').setFontSize(7.9).splitTextToSize(name, widths[1] - 4).length;
    const descLines = desc
      ? desc.split('\n').reduce((sum, l) => sum + Math.max(1, pdf.setFont('NotoSans', 'normal').setFontSize(7.2).splitTextToSize(l, widths[1] - 4).length), 0)
      : 0;
    const productCellHeight = 3.6 + nameLines * 3.6 + (descLines ? 0.5 + descLines * 3.4 : 0);
    const otherHeight = Math.max(7.6, ...cells.map((value, cellIndex) => {
      if (cellIndex === 1) return 0;
      const lines = String(value ?? '').split('\n');
      pdf.setFont('NotoSans', 'normal');
      pdf.setFontSize(7.9);
      const count = lines.reduce((total, line) => total + Math.max(1, pdf.splitTextToSize(line, widths[cellIndex] - 2.6).length), 0);
      return 3.4 + count * 3.6;
    }));
    const height = Math.max(7.6, productCellHeight, otherHeight);
    if (y + height > PAGE_HEIGHT - 20) {
      y = addPage(pdf);
      y = drawTableRow(pdf, y, headers, widths, theme, { header: true, height: 9.2 });
    }
    y = drawTableRow(pdf, y, cells, widths, theme, { product: true, height });
  }

  const totalLabelWidth = widths.slice(0, -1).reduce((sum, w) => sum + w, 0);
  const totalValueWidth = widths[widths.length - 1];
  const summaryRows = buildSummaryRows(quotation, summary);
  const preRows = summaryRows.preTotalRows;
  if (preRows.length) {
    y = ensureSpace(pdf, y, preRows.length * 7.8 + 10, 20);
    preRows.forEach((row) => {
      pdf.setFillColor(...theme.totalBg);
      pdf.rect(MARGIN, y, CONTENT_WIDTH, 7.8, 'F');
      pdf.setDrawColor(...theme.rowBorder);
      pdf.rect(MARGIN, y, totalLabelWidth, 7.8);
      pdf.rect(MARGIN + totalLabelWidth, y, totalValueWidth, 7.8);
      drawWrappedText(pdf, row.label, MARGIN + totalLabelWidth - 3.5, y + 2.1, totalLabelWidth - 7, { font: 'bold', size: 7.9, align: 'right', color: COLOR_TEXT_DARK });
      drawWrappedText(pdf, formatSignedCurrency(row.value), MARGIN + totalLabelWidth + totalValueWidth / 2, y + 2.1, totalValueWidth - 2, { font: 'bold', size: 7.9, align: 'center', color: COLOR_TEXT_DARK });
      y += 7.8;
    });
  }
  y = ensureSpace(pdf, y, 10, 20);
  pdf.setFillColor(...theme.totalBg);
  pdf.rect(MARGIN, y, totalLabelWidth, 8.8, 'F');
  pdf.setDrawColor(...theme.rowBorder);
  pdf.setLineWidth(0.2);
  pdf.rect(MARGIN, y, totalLabelWidth, 8.8);
  drawWrappedText(pdf, summaryRows.totalRow.label, MARGIN + totalLabelWidth - 3.5, y + 2.7, totalLabelWidth - 7, { font: 'bold', size: 8.1, align: 'right', color: COLOR_TEXT_DARK });
  pdf.setFillColor(...theme.primaryDark);
  pdf.rect(MARGIN + totalLabelWidth, y, totalValueWidth, 8.8, 'F');
  drawWrappedText(pdf, formatCurrency(summaryRows.totalRow.value), MARGIN + totalLabelWidth + totalValueWidth / 2, y + 2.7, totalValueWidth - 2, { font: 'bold', size: 8.3, align: 'center', color: [255, 255, 255] });
  y += 8.8;

  // Amount in words
  pdf.setFont('NotoSans', 'normal');
  pdf.setFontSize(7.6);
  const wordsLines = pdf.splitTextToSize(summaryRows.wordsText, CONTENT_WIDTH - 6);
  const wordsHeight = Math.max(6.8, wordsLines.length * 3.6 + 2.8);
  y = ensureSpace(pdf, y, wordsHeight, 20);
  pdf.setDrawColor(...theme.rowBorder);
  pdf.rect(MARGIN, y, CONTENT_WIDTH, wordsHeight);
  drawWrappedText(pdf, summaryRows.wordsText, MARGIN + 3, y + 1.7, CONTENT_WIDTH - 6, { size: 7.6, lineHeight: 3.6, color: COLOR_TEXT_BODY });
  y += wordsHeight + 5.5;

  // Terms with numbered badges
  y = ensureSpace(pdf, y, 12, 20);
  drawWrappedText(pdf, 'ĐIỀU KHOẢN & THÔNG TIN BỔ SUNG', MARGIN, y, CONTENT_WIDTH, { font: 'bold', size: 9.0, color: COLOR_TEXT_DARK });
  y += 5.4;
  Object.entries(TERM_LABELS).forEach(([key, label], index) => {
    const value = quotation.terms?.[key] || '—';
    const labelStr = `${label}:`;
    pdf.setFont('NotoSans', 'bold');
    pdf.setFontSize(7.4);
    const lblWidth = pdf.getTextWidth(`${labelStr} `);
    const textWidth = CONTENT_WIDTH - 7;
    const valueLines = pdf.setFont('NotoSans', 'normal').setFontSize(7.4).splitTextToSize(value, textWidth - lblWidth);
    const rowHeightValue = Math.max(4.5, Math.max(1, valueLines.length) * 3.5);
    y = ensureSpace(pdf, y, rowHeightValue + 1.2, 20);
    pdf.setFillColor(...theme.primary);
    pdf.circle(MARGIN + 2, y + 1.75, 1.9, 'F');
    pdf.setFont('NotoSans', 'bold');
    pdf.setFontSize(6.3);
    pdf.setTextColor(255, 255, 255);
    pdf.text(String(index + 1), MARGIN + 2, y + 1.85, { align: 'center', baseline: 'middle' });
    pdf.setFont('NotoSans', 'bold');
    pdf.setFontSize(7.4);
    pdf.setTextColor(...COLOR_TEXT_DARK);
    pdf.text(labelStr, MARGIN + 5.8, y + 0.2, { baseline: 'top' });
    drawWrappedText(pdf, value, MARGIN + 5.8 + lblWidth, y + 0.2, textWidth - lblWidth, { size: 7.4, lineHeight: 3.5, color: COLOR_TEXT_BODY });
    y += rowHeightValue + 1.2;
  });
  y += 3.8;

  y = ensureSpace(pdf, y, 8, 20);
  y += drawWrappedText(pdf, 'Trân trọng kính chào Quý khách hàng!', MARGIN, y, CONTENT_WIDTH, { size: 8.0, color: COLOR_TEXT_BODY }) + 4.5;

  // Bottom block: optional Bank Info (left) + Company signature & stamp (right)
  let bankBlock = null;
  let bankHeight = 0;
  const bankWidth = 100;
  const bankHeaderH = 6.2;
  if (company.bank) {
    bankBlock = measureCardRows(pdf, [
      ['Chủ tài khoản', company.bank.accountName],
      ['Số tài khoản', company.bank.accountNo],
      ['Ngân hàng', company.bank.bankName],
      ['Địa chỉ NH', company.bank.branchAddress],
    ], bankWidth - 26, 7.2, 3.3, 4.1);
    bankHeight = bankHeaderH + bankBlock.reduce((sum, r) => sum + r.height, 0) + 3.2;
  }

  const bottomNeeded = Math.max(bankHeight, 39) + 4;
  y = ensureSpace(pdf, y, bottomNeeded, 20);
  const signatureTop = y;

  if (bankBlock) {
    pdf.setFillColor(...theme.totalBg);
    pdf.roundedRect(MARGIN, signatureTop, bankWidth, bankHeight, 2, 2, 'F');
    pdf.setFillColor(...theme.tint);
    pdf.rect(MARGIN + 0.2, signatureTop + 0.2, bankWidth - 0.4, bankHeaderH - 0.2, 'F');
    pdf.setDrawColor(...theme.border);
    pdf.setLineWidth(0.2);
    pdf.line(MARGIN, signatureTop + bankHeaderH, MARGIN + bankWidth, signatureTop + bankHeaderH);
    drawRoundedBorder(pdf, MARGIN, signatureTop, bankWidth, bankHeight, theme.border, 2);
    drawWrappedText(pdf, 'THÔNG TIN CHUYỂN KHOẢN', MARGIN + 3.2, signatureTop + 1.65, bankWidth - 6.4, {
      font: 'bold', size: 7.5, color: theme.primaryDark,
    });
    let bankRowY = signatureTop + bankHeaderH + 2.0;
    bankBlock.forEach((row) => {
      drawWrappedText(pdf, row.label, MARGIN + 3.2, bankRowY, 21, { size: 7.1, lineHeight: 3.3, color: COLOR_TEXT_MUTED });
      pdf.setFont('NotoSans', 'bold');
      pdf.setFontSize(row.label === 'Số tài khoản' ? 8.1 : 7.0);
      pdf.setTextColor(...(row.label === 'Số tài khoản' ? theme.primaryDark : COLOR_TEXT_DARK));
      pdf.text(row.lines, MARGIN + 24, bankRowY, { baseline: 'top' });
      bankRowY += row.height;
    });
  }

  const signatureColWidth = 76;
  const rightColX = PAGE_WIDTH - MARGIN - signatureColWidth;
  const rightColCenter = rightColX + signatureColWidth / 2;
  drawWrappedText(pdf, company.name, rightColCenter, signatureTop + 0.3, signatureColWidth, {
    font: 'bold', size: 7.8, align: 'center', color: COLOR_TEXT_DARK,
  });
  if (stampData) {
    const maxSize = (company.bank ? 42 : 26) * (Number(stampPosition?.scale) || 1);
    const stampWidth = stampAspect >= 1 ? maxSize : maxSize * stampAspect;
    const stampHeight = stampAspect >= 1 ? maxSize / stampAspect : maxSize;
    const placement = computePdfStampPlacement({
      stampPosition, stampWidth, stampHeight, defaultCenterX: rightColCenter, defaultCenterY: signatureTop + 18,
    });
    pdf.addImage(stampData, placement.x, placement.y, stampWidth, stampHeight, undefined, 'FAST');
  }
  const sigLineY = signatureTop + 32;
  pdf.setDrawColor(156, 163, 175);
  pdf.setLineWidth(0.25);
  pdf.line(rightColX + 10, sigLineY, rightColX + signatureColWidth - 10, sigLineY);
  drawWrappedText(pdf, '(Ký, đóng dấu)', rightColCenter, sigLineY + 1.6, signatureColWidth, { size: 7.1, align: 'center', color: COLOR_TEXT_MUTED });
  y = Math.max(signatureTop + bankHeight, sigLineY + 6.5);

  // Footer bars (full bleed to page edges)
  y = ensureSpace(pdf, y, 16);
  const footerY = Math.max(y, PAGE_HEIGHT - 16);
  pdf.setFillColor(...theme.footerTop);
  pdf.rect(0, footerY, PAGE_WIDTH, 10, 'F');
  const contactLine = `${company.phone}   |   ${company.email}   |   ${company.website}   |   ${company.footerAddress || company.address}`;
  drawWrappedText(pdf, contactLine, PAGE_WIDTH / 2, footerY + 3.4, PAGE_WIDTH - 16, { size: 6.9, align: 'center', font: 'bold', color: [255, 255, 255] });
  pdf.setFillColor(...theme.footerBottom);
  pdf.rect(0, footerY + 10, PAGE_WIDTH, 6, 'F');
  drawWrappedText(pdf, `—— ${company.footerTagline} ——`, PAGE_WIDTH / 2, footerY + 12, PAGE_WIDTH - 16, { size: 6.4, align: 'center', font: 'bold', color: theme.footerText });

  const filename = `Bao-gia-${fileSlug(quotation.quotation_no)}-${fileSlug(quotation.customer_name)}.pdf`;
  pdf.save(filename);
  return filename;
}
