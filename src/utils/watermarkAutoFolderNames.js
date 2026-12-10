import { normalizeProductName, validateProductName } from './watermarkAutoNaming.js';

export function getOutputFolderName(product) {
  return product.outputFolderName ?? product.folderName;
}

/** Validate the whole import before changing any product. Rows may be sorted or omitted. */
export function prepareFolderNameChanges(rows, products) {
  if (!rows.length) throw new Error('File Excel chưa có thư mục sản phẩm.');
  const byId = new Map(products.map((product) => [product.excelId, product]));
  const seen = new Set();
  return rows.map(({ id, name, rowNumber }) => {
    const prefix = `Dòng ${rowNumber}: `;
    const product = byId.get(id);
    if (!product) throw new Error(`${prefix}ID folder không thuộc danh sách hiện tại. Hãy xuất lại Excel từ trang này.`);
    if (seen.has(id)) throw new Error(`${prefix}ID folder bị trùng trong Excel.`);
    seen.add(id);
    const folderName = String(name ?? '').normalize('NFC').trim();
    // Validate a single Windows folder component, never a path.
    if (Array.from(folderName).some((char) => char.charCodeAt(0) < 32)
      || /[<>:"/\\|?*]/.test(folderName) || /[. ]$/.test(folderName)
      || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(folderName)
      || /^(named|result)$/i.test(folderName)) {
      throw new Error(`${prefix}tên folder không hợp lệ hoặc là tên dành riêng. Không dùng đường dẫn hay ký tự < > : " / \\ | ? *.`);
    }
    const nameError = validateProductName(normalizeProductName(folderName));
    if (nameError) throw new Error(`${prefix}${nameError.replace('Hãy đổi tên thư mục trên máy rồi chọn lại.', 'Hãy sửa cột “Tên folder mới” trong Excel.')}`);
    return { product, folderName, name: normalizeProductName(folderName), rowNumber };
  });
}

/**
 * Rejects duplicate target names within the rename batch, collisions with other
 * products in the current list, and collisions with existing entries on disk
 * inside each parent directory (outside Result).
 * @param {Array<{ product: object, folderName: string, name: string, rowNumber?: number }>} changes
 * @param {Array<object>} allProducts
 * @param {Map<object, Map<string, { name: string, kind: string }>>} [parentEntriesByHandle]
 */
export function validateFolderRenameConflicts(changes, allProducts, parentEntriesByHandle = new Map()) {
  if (!changes.length) return;
  const changeById = new Map(changes.map((item) => [item.product.id, item]));
  const seenTargets = new Map();

  for (const item of changes) {
    const prefix = item.rowNumber ? `Dòng ${item.rowNumber}: ` : '';
    const key = item.folderName.toLowerCase();
    if (seenTargets.has(key)) {
      throw new Error(`${prefix}tên folder “${item.folderName}” bị trùng với một folder khác trong danh sách đổi tên. Hãy sửa để tránh ghi đè hoặc gộp nhầm.`);
    }
    seenTargets.set(key, item);
  }

  const finalNameOwners = new Map();
  for (const other of allProducts) {
    const otherFinalName = changeById.get(other.id)?.folderName ?? getOutputFolderName(other);
    const key = otherFinalName.toLowerCase();
    const list = finalNameOwners.get(key);
    if (list) list.push({ id: other.id, name: otherFinalName });
    else finalNameOwners.set(key, [{ id: other.id, name: otherFinalName }]);
  }

  for (const item of changes) {
    const prefix = item.rowNumber ? `Dòng ${item.rowNumber}: ` : '';
    const key = item.folderName.toLowerCase();
    const conflict = finalNameOwners.get(key)?.find((owner) => owner.id !== item.product.id);
    if (conflict) {
      throw new Error(`${prefix}tên folder “${item.folderName}” bị trùng với thư mục sản phẩm “${conflict.name}” đang có trong danh sách. Hãy chọn tên khác.`);
    }
  }

  // Group changes by parentHandle to check against existing disk entries.
  const byParent = new Map();
  for (const item of changes) {
    if (!item.product.parentHandle) continue;
    const list = byParent.get(item.product.parentHandle) ?? [];
    list.push(item);
    byParent.set(item.product.parentHandle, list);
  }

  for (const [parentHandle, items] of byParent) {
    const entries = parentEntriesByHandle.get(parentHandle);
    if (!entries) continue;
    const vacating = new Set(items.map((item) => item.product.folderName.toLowerCase()));
    for (const item of items) {
      const prefix = item.rowNumber ? `Dòng ${item.rowNumber}: ` : '';
      const targetKey = item.folderName.toLowerCase();
      const selfKey = item.product.folderName.toLowerCase();
      if (targetKey === selfKey) continue;
      const existing = entries.get(targetKey);
      if (existing && !vacating.has(targetKey)) {
        const label = existing.kind === 'directory' ? 'thư mục' : 'file';
        throw new Error(`${prefix}bên ngoài Result đã có sẵn ${label} “${existing.name}”. Hãy chọn tên khác để tránh ghi đè hoặc gộp nhầm.`);
      }
    }
  }
}
