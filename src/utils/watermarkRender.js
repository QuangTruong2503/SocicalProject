// DOM-free watermark drawing, shared by the Web Worker (OffscreenCanvas) and the
// main-thread fallback (<canvas>) so both produce identical images.

/** Longest edge of an exported image. 4096² is also iOS Safari's canvas area limit. */
export const MAX_OUTPUT_DIMENSION = 4096;
/** maxDimension value that keeps the decoded (EXIF-oriented) size: fitWithin() never scales for 0. */
export const KEEP_ORIGINAL_SIZE = 0;

export const OUTPUT_SIZE_PRESETS = Object.freeze([
  Object.freeze({
    id: '800x600',
    label: '800 × 600 px (giữ tỷ lệ + nền trắng)',
    shortLabel: '800 × 600',
    previewLabel: 'Khung 800 × 600 px',
    hint: 'Ảnh xuất dạng JPG. 800 × 600 giữ tỷ lệ và thêm nền trắng khi cần.',
    extension: 'jpg',
    mimeType: 'image/jpeg',
  }),
  Object.freeze({
    id: '1200-jpg',
    label: 'Đề xuất: 1200 px · JPG (100–250 KB, giữ độ nét)',
    shortLabel: '1200 px · JPG (Đề xuất)',
    previewLabel: 'Đề xuất 1200 px · JPG (100–250 KB)',
    hint: 'Giảm dung lượng nhưng giữ nguyên độ nét: cạnh dài tối đa 1200 px (giữ tỷ lệ, không phóng to ảnh nhỏ), định dạng JPG mục tiêu 100–250 KB.',
    extension: 'jpg',
    mimeType: 'image/jpeg',
    recommended: true,
    maxDimension: 1200,
    targetMinBytes: 100 * 1024,
    targetMaxBytes: 250 * 1024,
  }),
  Object.freeze({
    id: '1200-webp',
    label: 'Đề xuất: 1200 px · WebP (100–250 KB, giữ độ nét)',
    shortLabel: '1200 px · WebP (Đề xuất)',
    previewLabel: 'Đề xuất 1200 px · WebP (100–250 KB)',
    hint: 'Giảm dung lượng nhưng giữ nguyên độ nét: cạnh dài tối đa 1200 px (giữ tỷ lệ, không phóng to ảnh nhỏ), định dạng WebP mục tiêu 100–250 KB.',
    extension: 'webp',
    mimeType: 'image/webp',
    recommended: true,
    maxDimension: 1200,
    targetMinBytes: 100 * 1024,
    targetMaxBytes: 250 * 1024,
  }),
  Object.freeze({
    id: 'original',
    label: 'Kích thước gốc',
    shortLabel: 'Kích thước gốc',
    previewLabel: 'Kích thước gốc',
    hint: 'Ảnh xuất dạng JPG, giữ nguyên kích thước gốc của ảnh.',
    extension: 'jpg',
    mimeType: 'image/jpeg',
  }),
]);

export const OUTPUT_SIZE_IDS = Object.freeze(OUTPUT_SIZE_PRESETS.map((preset) => preset.id));

const OUTPUT_SIZE_PRESET_MAP = new Map(OUTPUT_SIZE_PRESETS.map((preset) => [preset.id, preset]));

export function normalizeOutputSize(value) {
  return OUTPUT_SIZE_PRESET_MAP.has(value) ? value : '800x600';
}

export function getOutputSizePreset(value) {
  return OUTPUT_SIZE_PRESET_MAP.get(normalizeOutputSize(value));
}

export function getOutputExtension(value) {
  return getOutputSizePreset(value).extension;
}

export function getOutputMimeType(value) {
  return getOutputSizePreset(value).mimeType;
}

/**
 * Binary-searches encoding quality (integer percent `minQuality..maxQuality`)
 * so the resulting Blob stays within `[targetMinBytes, targetMaxBytes]` while
 * maximizing sharpness when the initial encode is smaller than `targetMinBytes`.
 */
export async function encodeAdaptiveBlob(
  encodeAt,
  {
    targetMinBytes = 100 * 1024,
    targetMaxBytes = 250 * 1024,
    minQuality = 45,
    maxQuality = 92,
    initialQuality = 86,
  } = {},
) {
  const q0 = Math.max(minQuality, Math.min(maxQuality, Math.round(initialQuality)));
  const buf0 = await encodeAt(q0 / 100);
  if (buf0.size <= targetMaxBytes) {
    if (buf0.size >= targetMinBytes || q0 >= maxQuality) return buf0;
    const highBuf = await encodeAt(maxQuality / 100);
    if (highBuf.size <= targetMaxBytes) return highBuf;
    let lo = q0 + 1;
    let hi = maxQuality - 1;
    let best = buf0;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = await encodeAt(mid / 100);
      if (candidate.size <= targetMaxBytes) {
        best = candidate;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  let lo = minQuality;
  let hi = q0 - 1;
  let bestUnder = null;
  let smallest = buf0;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = await encodeAt(mid / 100);
    if (candidate.size < smallest.size) smallest = candidate;
    if (candidate.size <= targetMaxBytes) {
      bestUnder = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return bestUnder || smallest;
}

export const LOGO_POSITIONS = [
  'top-left', 'top-center', 'top-right',
  'center-left', 'center', 'center-right',
  'bottom-left', 'bottom-center', 'bottom-right',
];

// Upper bound on tiled draw calls, for tiny logos on huge images.
const MAX_TILES = 4000;

export function bounded(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

/** Scale (width, height) down so the longest edge is at most maxDimension. Never upscales. */
export function fitWithin(width, height, maxDimension) {
  const scale = maxDimension ? Math.min(1, maxDimension / Math.max(width, height)) : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Logo width as a percentage of the image width for a given "size" option (10–200). */
export function logoWidthPercent(size) {
  return Math.round(bounded(size, 10, 200, 60) * 0.2 * 10) / 10;
}

/**
 * Where to draw the logo. Pure so it can be unit-tested.
 * @returns {{ width: number, height: number, alpha: number, positions: Array<{ x: number, y: number }> }}
 */
export function computeLogoPlacement(canvasWidth, canvasHeight, logoWidth, logoHeight, options = {}) {
  const size = bounded(options.size, 10, 200, 60);
  const ratio = logoHeight / logoWidth;
  const width = Math.max(1, Math.min(canvasWidth * 0.2 * size / 100, canvasHeight * 0.96 / ratio));
  const height = Math.max(1, width * ratio);
  const alpha = bounded(options.opacity, 0, 100, 60) / 100;

  if (options.tiled) {
    const gapX = Math.max(width * 1.5, canvasWidth / 100);
    const gapY = Math.max(height * 1.5, canvasHeight / 100);
    const positions = [];

    for (let row = 0; row * gapY < canvasHeight && positions.length < MAX_TILES; row += 1) {
      for (let col = 0; col * gapX < canvasWidth + gapX && positions.length < MAX_TILES; col += 1) {
        positions.push({ x: col * gapX - (row % 2 ? gapX / 2 : 0), y: row * gapY });
      }
    }

    return { width, height, alpha, positions };
  }

  const position = LOGO_POSITIONS.includes(options.logoPosition) ? options.logoPosition : 'center';
  const pad = Math.min(canvasWidth, canvasHeight) * bounded(options.margin, 0, 20, 2) / 100;
  const x = position.includes('left') ? pad : position.includes('right') ? canvasWidth - width - pad : (canvasWidth - width) / 2;
  const y = position.startsWith('top') ? pad : position.startsWith('bottom') ? canvasHeight - height - pad : (canvasHeight - height) / 2;

  return { width, height, alpha, positions: [{ x, y }] };
}

/**
 * Draws source + logo onto a 2D context of size (width, height).
 * Works with CanvasRenderingContext2D and OffscreenCanvasRenderingContext2D.
 */
export function drawWatermark(ctx, source, logo, options, width, height) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);

  if (!logo) return;

  const logoWidth = logo.width || logo.naturalWidth;
  const logoHeight = logo.height || logo.naturalHeight;
  if (!logoWidth || !logoHeight) return;

  const placement = computeLogoPlacement(width, height, logoWidth, logoHeight, options);
  ctx.globalAlpha = placement.alpha;
  for (const { x, y } of placement.positions) {
    ctx.drawImage(logo, x, y, placement.width, placement.height);
  }
  ctx.globalAlpha = 1;
}

/** Fits the source into (width, height) with white letterboxing, preserving aspect ratio. */
export function drawLetterboxed(ctx, source, width, height) {
  const sourceWidth = source.width || source.naturalWidth;
  const sourceHeight = source.height || source.naturalHeight;
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
}
