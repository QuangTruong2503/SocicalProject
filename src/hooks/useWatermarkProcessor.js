/**
 * Main-thread canvas processing. Used directly for previews of the logo and as
 * the fallback of src/utils/watermarkEngine.js when Web Workers / OffscreenCanvas
 * are unavailable. Drawing itself lives in src/utils/watermarkRender.js.
 */
import { drawLetterboxed, drawWatermark, encodeAdaptiveBlob, fitWithin } from '../utils/watermarkRender.js';

export function loadWatermarkImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => finish(new Error('Đọc ảnh quá thời gian. Hãy thử ảnh khác.')), 30000);
    const finish = (error) => {
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      if (error) reject(error);
      else resolve(image);
    };
    image.onload = () => finish();
    image.onerror = () => finish(new Error('Không thể đọc ảnh. Hãy chọn một ảnh hợp lệ.'));
    image.src = url;
  });
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error('Không thể xuất ảnh. Hãy thử ảnh nhỏ hơn.')),
    mimeType,
    quality,
  ));
}

async function exportCanvas(canvas, draw, quality = 0.92, { mimeType = 'image/jpeg', targetMinBytes = null, targetMaxBytes = null } = {}) {
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Thiết bị không đủ bộ nhớ để xử lý ảnh này.');
    draw(context);
    if (targetMaxBytes) {
      return await encodeAdaptiveBlob(
        (q) => canvasToBlob(canvas, mimeType, q),
        {
          targetMinBytes: targetMinBytes ?? 100 * 1024,
          targetMaxBytes,
          initialQuality: mimeType === 'image/webp' ? 84 : 86,
        },
      );
    }
    return await canvasToBlob(canvas, mimeType, quality);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * @param {File | Blob} sourceFile
 * @param {string | HTMLImageElement | HTMLCanvasElement | ImageBitmap | null} logo URL or decoded image
 * @param {{ maxDimension?: number, quality?: number, mimeType?: string, targetMinBytes?: number | null, targetMaxBytes?: number | null } & Record<string, unknown>} options
 */
export async function processWatermark(sourceFile, logo, options = {}) {
  const sourceUrl = URL.createObjectURL(sourceFile);
  try {
    const img = await loadWatermarkImage(sourceUrl);
    const logoImage = typeof logo === 'string' ? await loadWatermarkImage(logo) : logo;
    const canvas = document.createElement('canvas');
    const size = fitWithin(img.naturalWidth, img.naturalHeight, options.maxDimension);
    canvas.width = size.width;
    canvas.height = size.height;
    return await exportCanvas(
      canvas,
      (ctx) => drawWatermark(ctx, img, logoImage, options, size.width, size.height),
      options.quality ?? 0.92,
      {
        mimeType: options.mimeType || 'image/jpeg',
        targetMinBytes: options.targetMinBytes ?? null,
        targetMaxBytes: options.targetMaxBytes ?? null,
      },
    );
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

/** Resize proportionally (no upscale, no letterbox) and adaptively compress to target KB range. */
export async function optimizeBlob(
  blob,
  { maxDimension = 1200, mimeType = 'image/jpeg', targetMinBytes = 100 * 1024, targetMaxBytes = 250 * 1024 } = {},
) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadWatermarkImage(url);
    const size = fitWithin(img.naturalWidth || img.width, img.naturalHeight || img.height, maxDimension);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    return await exportCanvas(
      canvas,
      (ctx) => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size.width, size.height);
        ctx.drawImage(img, 0, 0, size.width, size.height);
      },
      mimeType === 'image/webp' ? 0.84 : 0.86,
      { mimeType, targetMinBytes, targetMaxBytes },
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Resize with white letterboxing, preserving the source aspect ratio. */
export async function resizeBlob(blob, width = 800, height = 600) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadWatermarkImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return await exportCanvas(canvas, (ctx) => drawLetterboxed(ctx, img, width, height), 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function normalizeImageName(value, fallback = 'image', extension = 'jpg') {
  const ext = extension === 'webp' ? 'webp' : 'jpg';
  const base = String(value || '').trim().replace(/\.(jpe?g|png|webp|gif|svg|avif|bmp|heic|tiff?)$/i, '')
    .replace(/[<>:"/\\|?*]/g, '-').replace(/[. ]+$/, '').slice(0, 180);
  return `${base || fallback}.${ext}`;
}

export function buildFileName(baseName, index, total) {
  const name = normalizeImageName(baseName).slice(0, -4);
  return total === 1 ? `${name}.jpg` : `${name}_${String(index + 1).padStart(2, '0')}.jpg`;
}

/**
 * Final download names for a list of results: normalized, with "-2", "-3"…
 * appended to case-insensitive duplicates. ZIP entries, single downloads and
 * Haravan links all use this so they always agree.
 * @param {Array<{ fileName: string }>} results
 * @param {'jpg' | 'webp'} [extension]
 * @returns {string[]}
 */
export function getUniqueFileNames(results, extension = 'jpg') {
  const ext = extension === 'webp' ? 'webp' : 'jpg';
  const suffixPattern = new RegExp(`\\.${ext}$`, 'i');
  const used = new Set();

  return results.map((result) => {
    const normalized = normalizeImageName(result.fileName, 'image', ext);
    let candidate = normalized;
    let suffix = 2;

    while (used.has(candidate.toLocaleLowerCase('vi'))) {
      candidate = normalized.replace(suffixPattern, `-${suffix}.${ext}`);
      suffix += 1;
    }

    used.add(candidate.toLocaleLowerCase('vi'));
    return candidate;
  });
}
