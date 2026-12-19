import JSZip from 'jszip';
import { saveAs } from './fileSaver.js';
import { buildSummaryRows, fileSlug, itemVatRate, TERM_LABELS } from './quotation.js';

const TEMPLATE_URL = '/templates/bao-gia-minh-triet.xlsx';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

function escapeXml(value) {
  const xmlSafeValue = Array.from(String(value ?? ''))
    .filter((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint === 9 || codePoint === 10 || codePoint === 13 || codePoint >= 32;
    })
    .join('');
  return xmlSafeValue.replace(/\r\n?/g, '\n').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inlineCell(ref, style, value, numeric = false, formula = '') {
  const styleAttr = style ? ` s="${style}"` : '';
  if (formula) return `<c r="${ref}"${styleAttr}><f>${escapeXml(formula)}</f><v>${Number(value) || 0}</v></c>`;
  if (numeric) return `<c r="${ref}"${styleAttr}><v>${Number(value) || 0}</v></c>`;
  return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function replaceCell(rowXml, column, row, value, { numeric = false, formula = '' } = {}) {
  const pattern = new RegExp(`<c\\s+([^>]*\\br="${column}${row}"[^>]*)\\/>|<c\\s+([^>]*\\br="${column}${row}"[^>]*)>[\\s\\S]*?<\\/c>`);
  const found = rowXml.match(pattern);
  const attrs = found?.[1] || found?.[2] || '';
  const style = attrs.match(/\bs="([^"]+)"/)?.[1] || '';
  const cell = inlineCell(`${column}${row}`, style, value, numeric, formula);
  if (found) return rowXml.replace(pattern, cell);
  return rowXml.replace('</row>', `${cell}</row>`);
}

function replaceProductTextCell(rowXml, column, row, productName, description) {
  const pattern = new RegExp(`<c\\s+([^>]*\\br="${column}${row}"[^>]*)\\/>|<c\\s+([^>]*\\br="${column}${row}"[^>]*)>[\\s\\S]*?<\\/c>`);
  const found = rowXml.match(pattern);
  const attrs = found?.[1] || found?.[2] || '';
  const style = attrs.match(/\bs="([^"]+)"/)?.[1] || '';
  const styleAttr = style ? ` s="${style}"` : '';
  const name = escapeXml(productName);
  const details = escapeXml(description);
  const richText = [
    `<c r="${column}${row}"${styleAttr} t="inlineStr"><is>`,
    '<r><rPr><rFont val="Times New Roman"/><family val="1"/><b/><sz val="11"/></rPr>',
    `<t xml:space="preserve">${name}</t></r>`,
    details
      ? `<r><rPr><rFont val="Times New Roman"/><family val="1"/><sz val="11"/></rPr><t xml:space="preserve">\n${details}</t></r>`
      : '',
    '</is></c>',
  ].join('');
  if (found) return rowXml.replace(pattern, richText);
  return rowXml.replace('</row>', `${richText}</row>`);
}

function setProductRowHeight(rowXml, productName, description) {
  const countLines = (value) => String(value || '').replace(/\r\n?/g, '\n').split('\n')
    .reduce((total, line) => total + Math.max(1, Math.ceil(Array.from(line).length / 42)), 0);
  const lineCount = countLines(productName) + (description ? countLines(description) : 0);
  const height = Math.min(180, Math.max(24, lineCount * 15.75 + 4));
  return rowXml.replace(/<row\s+([^>]*)>/, (match, attrs) => {
    const withoutHeight = attrs.replace(/\sht="[^"]*"/, '').replace(/\scustomHeight="[^"]*"/, '');
    return `<row ${withoutHeight} ht="${height}" customHeight="1">`;
  });
}

function shiftRow(rowXml, oldRow, newRow) {
  return rowXml.replace(new RegExp(`r="${oldRow}"`, 'g'), `r="${newRow}"`)
    .replace(new RegExp(`([A-Z]+)${oldRow}(?=[":<])`, 'g'), `$1${newRow}`);
}

function setTemplateValue(xml, ref, value, options) {
  const row = Number(ref.match(/\d+/)[0]);
  const column = ref.match(/[A-Z]+/)[0];
  const rowPattern = new RegExp(`<row\\s+[^>]*\\br="${row}"[\\s\\S]*?<\\/row>`);
  return xml.replace(rowPattern, (rowXml) => replaceCell(rowXml, column, row, value, options));
}

// Styles of the template (xl/styles.xml): 26 = bordered amount, 18 = bordered left-aligned text.
const FALLBACK_SUBTOTAL_VALUE_STYLE = '26';
const FALLBACK_WORDS_STYLE = '18';
const WORDS_FIRST_COLUMN = 'B';
const WORDS_COLUMNS = ['B', 'C', 'D', 'E', 'F', 'G', 'H'];

function rowsShift(quotation, summary) {
  const delta = Math.max(0, (quotation.items?.length || 0) - 1);
  const extra = buildSummaryRows(quotation, summary).preTotalRows.length;
  // +1: the "Bằng chữ" row is always inserted right after the total row.
  return { delta, extra, totalShift: delta + extra + 1 };
}

/**
 * Adds two cell styles to the template: the light-green amount of a subtotal row (the total keeps
 * its dark fill) and the italic "Bằng chữ" text. Falls back to existing styles if the template
 * changes shape.
 */
export function addSummaryStyles(stylesXml) {
  const fonts = stylesXml.match(/<fonts count="(\d+)"[^>]*>([\s\S]*?)<\/fonts>/);
  const xfs = stylesXml.match(/<cellXfs count="(\d+)"[^>]*>([\s\S]*?)<\/cellXfs>/);
  if (!fonts || !xfs) {
    return { stylesXml, subtotalValueStyle: FALLBACK_SUBTOTAL_VALUE_STYLE, wordsStyle: FALLBACK_WORDS_STYLE };
  }
  const italicFontId = Number(fonts[1]);
  const subtotalValueStyle = Number(xfs[1]);
  const wordsStyle = subtotalValueStyle + 1;
  const italicFont = '<font><i/><sz val="11"/><color theme="1"/><name val="Times New Roman"/><family val="1"/></font>';
  const subtotalXf = '<xf numFmtId="165" fontId="12" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>';
  const wordsXf = `<xf numFmtId="0" fontId="${italicFontId}" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`;
  const next = stylesXml
    .replace(fonts[0], fonts[0].replace(`count="${fonts[1]}"`, `count="${italicFontId + 1}"`).replace('</fonts>', `${italicFont}</fonts>`))
    .replace(xfs[0], xfs[0].replace(`count="${xfs[1]}"`, `count="${wordsStyle + 1}"`).replace('</cellXfs>', `${subtotalXf}${wordsXf}</cellXfs>`));
  return { stylesXml: next, subtotalValueStyle: String(subtotalValueStyle), wordsStyle: String(wordsStyle) };
}

function wordsRowXml(rowNumber, text, style) {
  const cells = WORDS_COLUMNS.map((column) => (column === WORDS_FIRST_COLUMN
    ? inlineCell(`${column}${rowNumber}`, style, text)
    : `<c r="${column}${rowNumber}" s="${style}"/>`)).join('');
  // Columns B–H hold ~100 characters per line; merged cells do not auto-fit their height.
  const lines = Math.max(1, Math.ceil(Array.from(String(text)).length / 100));
  const height = Math.max(20, lines * 15 + 5);
  return `<row r="${rowNumber}" spans="2:10" ht="${height}" customHeight="1">${cells}</row>`;
}

function excelSerialDate(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const time = new Date(`${text}T00:00:00Z`).getTime();
  if (!Number.isFinite(time)) return null;
  return Math.floor((time - Date.UTC(1899, 11, 30)) / 86400000);
}

function buildSheetXml(source, quotation, summary, styles = {}) {
  const { delta, extra, totalShift } = rowsShift(quotation, summary);
  const summaryRows = buildSummaryRows(quotation, summary);
  const preRows = summaryRows.preTotalRows;
  const subtotalValueStyle = styles.subtotalValueStyle || FALLBACK_SUBTOTAL_VALUE_STYLE;
  const wordsStyle = styles.wordsStyle || FALLBACK_WORDS_STYLE;
  const perItemVat = summary.vatMode === 'per_item';
  // Chế độ VAT từng sản phẩm: ghi thuế suất ngay dưới mô tả vì mẫu Excel không có cột VAT.
  const productDetails = (item) => [
    item.product_name ? (item.description || '') : '',
    perItemVat ? `VAT ${itemVatRate(item)}%` : '',
  ].filter(Boolean).join('\n');
  const rows = [...source.matchAll(/<row[\s\S]*?<\/row>/g)].map((match) => match[0]);
  const templateProduct = rows.find((row) => /\br="17"/.test(row));
  const rebuilt = [];

  for (const row of rows) {
    const oldRow = Number(row.match(/\br="(\d+)"/)?.[1]);
    if (oldRow === 17) {
      quotation.items.forEach((item, index) => {
        const rowNumber = 17 + index;
        let productRow = shiftRow(templateProduct, 17, rowNumber)
          .replace(/<f[\s\S]*?<\/f>/g, '');
        productRow = replaceCell(productRow, 'B', rowNumber, index + 1, { numeric: true });
        productRow = replaceProductTextCell(
          productRow,
          'C',
          rowNumber,
          item.product_name || item.description || '',
          productDetails(item),
        );
        productRow = replaceCell(productRow, 'D', rowNumber, item.brand || '');
        productRow = replaceCell(productRow, 'E', rowNumber, item.quantity, { numeric: true });
        productRow = replaceCell(productRow, 'F', rowNumber, item.unit);
        productRow = replaceCell(productRow, 'G', rowNumber, item.unit_price, { numeric: true });
        productRow = replaceCell(
          productRow,
          'H',
          rowNumber,
          Number(item.quantity) * Number(item.unit_price),
          { numeric: true },
        );
        productRow = setProductRowHeight(
          productRow,
          item.product_name || item.description || '',
          productDetails(item),
        );
        rebuilt.push(productRow);
      });
    } else if (oldRow === 18) {
      // Tạm tính / Chiết khấu / Phí vận chuyển / Tổng tiền / VAT x% above the total row.
      preRows.forEach((summaryRow, index) => {
        const rowNumber = 18 + delta + index;
        let preRow = shiftRow(row, 18, rowNumber).replace(/<f[\s\S]*?<\/f>/g, '');
        preRow = replaceCell(preRow, 'B', rowNumber, summaryRow.label);
        preRow = replaceCell(preRow, 'H', rowNumber, summaryRow.value, { numeric: true })
          .replace(new RegExp(`(<c r="H${rowNumber}")\\s+s="[^"]*"`), `$1 s="${subtotalValueStyle}"`);
        rebuilt.push(preRow);
      });
      const totalRow = 18 + delta + extra;
      let totalRowXml = shiftRow(row, 18, totalRow);
      totalRowXml = replaceCell(totalRowXml, 'B', totalRow, summaryRows.totalRow.label);
      rebuilt.push(totalRowXml);
      rebuilt.push(wordsRowXml(totalRow + 1, summaryRows.wordsText, wordsStyle));
    } else if (oldRow > 18) {
      rebuilt.push(shiftRow(row, oldRow, oldRow + totalShift));
    } else {
      rebuilt.push(row);
    }
  }

  let xml = source.replace(/<sheetData>[\s\S]*?<\/sheetData>/, `<sheetData>${rebuilt.join('')}</sheetData>`);
  const totalRow = 18 + delta + extra;
  const customerLines = [
    quotation.customer_name,
    quotation.tax_code ? `Mã số thuế: ${quotation.tax_code}` : '',
    quotation.address ? `Địa chỉ: ${quotation.address}` : '',
  ].filter(Boolean);
  xml = setTemplateValue(xml, 'C7', customerLines.join('\n'));
  xml = setTemplateValue(xml, 'C8', quotation.contact_name || '');
  xml = setTemplateValue(xml, 'C9', quotation.phone || '');
  xml = setTemplateValue(xml, 'H7', quotation.prepared_by_name || '');
  xml = setTemplateValue(xml, 'H8', quotation.prepared_by_phone || '');
  const excelDate = excelSerialDate(quotation.quotation_date);
  xml = excelDate === null ? setTemplateValue(xml, 'H9', '') : setTemplateValue(xml, 'H9', excelDate, { numeric: true });
  xml = setTemplateValue(xml, 'H10', quotation.quotation_no || 'BẢN NHÁP');
  xml = setTemplateValue(xml, `H${totalRow}`, summary.total, { numeric: true });

  const terms = quotation.terms || {};
  Object.keys(TERM_LABELS).forEach((key, index) => {
    const baseRow = 19 + index;
    xml = setTemplateValue(xml, `B${baseRow + totalShift}`, `${TERM_LABELS[key]}: ${terms[key] || ''}`);
  });

  // Template rows >= 18: row 18 (total) moves down by delta + extra, rows after it by totalShift.
  const shiftRowNumber = (row) => {
    if (row > 18) return row + totalShift;
    if (row === 18) return row + delta + extra;
    return row;
  };
  xml = xml.replace(/<dimension ref="A1:J\d+"\/>/, `<dimension ref="A1:J${27 + totalShift}"/>`);
  xml = xml.replace(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\/>/g, (match, c1, r1, c2, r2) =>
    `<mergeCell ref="${c1}${shiftRowNumber(Number(r1))}:${c2}${shiftRowNumber(Number(r2))}"/>`);
  const added = [
    ...preRows.map((_, index) => `<mergeCell ref="B${18 + delta + index}:G${18 + delta + index}"/>`),
    `<mergeCell ref="B${totalRow + 1}:H${totalRow + 1}"/>`,
  ];
  xml = xml.replace(/<mergeCells count="(\d+)">/, (match, count) => `<mergeCells count="${Number(count) + added.length}">${added.join('')}`);
  return xml;
}

async function createQuotationWorkbook(quotation, summary) {
  const response = await fetch(TEMPLATE_URL);
  if (!response.ok) throw new Error('Không tải được file Excel mẫu.');
  const blob = await buildQuotationWorkbook(await response.arrayBuffer(), quotation, summary);
  const filename = `Bao-gia-${fileSlug(quotation.quotation_no)}-${fileSlug(quotation.customer_name)}.xlsx`;
  return { blob, filename };
}

export async function exportQuotationToExcel(quotation, summary) {
  const { blob, filename } = await createQuotationWorkbook(quotation, summary);
  saveAs(blob, filename);
  return filename;
}

export async function buildQuotationWorkbook(templateBuffer, quotation, summary) {
  const zip = await JSZip.loadAsync(templateBuffer);
  const sheetPath = 'xl/worksheets/sheet1.xml';
  const { totalShift } = rowsShift(quotation, summary);

  const stylesPath = 'xl/styles.xml';
  let styles = {};
  if (zip.file(stylesPath)) {
    const result = addSummaryStyles(await zip.file(stylesPath).async('string'));
    zip.file(stylesPath, result.stylesXml);
    styles = result;
  }
  zip.file(sheetPath, buildSheetXml(await zip.file(sheetPath).async('string'), quotation, summary, styles));

  // Rows of the signature picture are 0-based; everything below the total moves by totalShift.
  const drawingPath = 'xl/drawings/drawing1.xml';
  if (totalShift && zip.file(drawingPath)) {
    let drawing = await zip.file(drawingPath).async('string');
    drawing = drawing.replace(/<xdr:twoCellAnchor[\s\S]*?name="Picture 2"[\s\S]*?<\/xdr:twoCellAnchor>/, (anchor) =>
      anchor.replace(/<xdr:row>(\d+)<\/xdr:row>/g, (_, row) => `<xdr:row>${Number(row) + totalShift}</xdr:row>`));
    zip.file(drawingPath, drawing);
  }

  const workbookPath = 'xl/workbook.xml';
  let workbookXml = await zip.file(workbookPath).async('string');
  const lastRow = 27 + totalShift;
  workbookXml = workbookXml.replace(/(localSheetId="0">[^<]*!\\?\$A\\?\$1:)[^<]+(<\/definedName>)/, `$1\\$H\\$${lastRow}$2`);
  workbookXml = workbookXml.replace(/<calcPr[^>]*\/>/, '<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>');
  zip.file(workbookPath, workbookXml);
  zip.remove('xl/calcChain.xml');
  const contentTypesPath = '[Content_Types].xml';
  zip.file(contentTypesPath, (await zip.file(contentTypesPath).async('string'))
    .replace(/<Override[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/, ''));
  const relsPath = 'xl/_rels/workbook.xml.rels';
  zip.file(relsPath, (await zip.file(relsPath).async('string'))
    .replace(/<Relationship[^>]*Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/calcChain"[^>]*\/>/, ''));

  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
}
