/**
 * File-name rules for "Đặt tên ảnh bằng AI", shared by the Edge Function
 * and the watermark page. It lives inside the function folder because the
 * Supabase bundler only ships that folder. Plain ESM
 * with no runtime APIs, so Deno, Node tests and Vite all import the same code.
 *
 * The model only returns a short descriptor per image; the product name the
 * user typed, normalization, de-duplication and the extension are applied here.
 */

export const DEFAULT_IMAGE_NAME_MODEL = 'gpt-6-luna';
export const IMAGE_NAME_MODELS = Object.freeze([
  { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
]);

export const IMAGE_NAME_SERVICE_TIERS = Object.freeze(['default', 'flex']);

export const IMAGE_NAME_LIMITS = Object.freeze({
  maxImagesPerRequest: 12,
  maxProductNameLength: 150,
  maxPromptLength: 10000,
  /** Data URL of the downscaled copy (≤384px JPEG q=0.7 is ~15–45k chars). */
  maxImageDataUrlLength: 450_000,
  maxBodyLength: 3_000_000,
  maxProductSlugLength: 100,
  maxDescriptorSlugLength: 50,
  maxDescriptorWords: 8,
  maxSuggestedNameLength: 150,
  maxPosition: 9999,
});

export const IMAGE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Concise, product-independent default prompt so the leading text block stays
 * identical across products and eligible for OpenAI prompt caching. Technical
 * rules (IDs, JSON schema, injection guard) live once in SYSTEM_INSTRUCTIONS.
 */
export const DEFAULT_IMAGE_NAME_PROMPT = `Đặt mô tả ngắn (descriptor) chuẩn SEO bằng tiếng Việt cho ảnh sản phẩm máy móc, dụng cụ và thiết bị công nghiệp.

- Chọn chi tiết nổi bật nhìn thấy rõ nhất: toàn cảnh; mặt trước, mặt sau, mặt bên, góc nghiêng, nhìn từ trên; hoặc bộ phận cụ thể (đầu kẹp, tay cầm, công tắc, bảng điều khiển, pin, bộ sạc, dây nguồn, phụ kiện, bao bì, tem thông số, thùng carton, kệ hàng).
- Ưu tiên 2–5 từ ngắn gọn, rõ nghĩa (tối đa ${IMAGE_NAME_LIMITS.maxDescriptorWords} từ); không thêm từ chỉ để đủ độ dài.
- Ví dụ: "toàn cảnh sản phẩm", "công tắc trên thân máy", "tem thông số", "hàng thực tế tại kho", "thùng sản phẩm xếp chồng". Chỉ dùng khi khớp ảnh thật.
- Chỉ mô tả "tại kho", "lô hàng", "giao hàng" khi bối cảnh thể hiện rõ; không suy diễn từ ảnh thùng carton. Với collage nhiều góc, có thể dùng "tổng hợp góc chụp".
- Không lặp tên sản phẩm, thương hiệu hoặc model; không thêm thông số, xuất xứ, chất liệu không có căn cứ; không dùng từ quảng cáo (giá rẻ, chính hãng, tốt nhất, hàng mới, nguyên seal).`;

/**
 * Detects an untouched pre-Phase-1 default prompt stored in localStorage so
 * returning users automatically receive the shorter, cache-friendly default
 * while customized prompts remain untouched.
 */
export function isLegacyDefaultImageNamePrompt(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.startsWith('Bạn hỗ trợ đặt tên ảnh sản phẩm chuẩn SEO cho website bán máy móc, dụng cụ và thiết bị công nghiệp.')
    && trimmed.includes('1. ĐƠN VỊ ẢNH VÀ ID')
    && trimmed.includes('5. ĐẦU RA CHO ỨNG DỤNG')
    && trimmed.endsWith('mọi trường hợp không chắc chắn đều được đánh dấu needsReview.');
}

/**
 * Lowercase ASCII slug: Vietnamese without diacritics, words joined by "-",
 * no leading/trailing/double hyphens. Cut at a hyphen when longer than maxLength.
 * "Máy khoan Bosch GSB 13 RE" → "may-khoan-bosch-gsb-13-re"
 */
export function slugifyFileName(value, maxLength = IMAGE_NAME_LIMITS.maxSuggestedNameLength) {
  const slug = String(value ?? '')
    // NFKD also maps "²", full-width "ＧＳＢ１３" etc. to plain ASCII.
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (slug.length <= maxLength) return slug;
  const cut = slug.slice(0, maxLength + 1);
  const boundary = cut.lastIndexOf('-');
  return (boundary > 0 ? cut.slice(0, boundary) : slug.slice(0, maxLength)).replace(/-+$/, '');
}

/**
 * Product slug + the model's descriptor. An empty/unusable descriptor falls
 * back to the product slug + position and is flagged for review.
 *
 * @param {{ productName: string, descriptor?: string, position: number, needsReview?: boolean }} input
 * @returns {{ suggestedName: string, needsReview: boolean }}
 */
export function composeSuggestedName({ productName, descriptor, position, needsReview = false }) {
  const productSlug = slugifyFileName(productName, IMAGE_NAME_LIMITS.maxProductSlugLength) || 'anh-san-pham';
  let descriptorSlug = slugifyFileName(descriptor, 200);

  // The model sometimes repeats the product name; it is already the prefix.
  while (descriptorSlug === productSlug || descriptorSlug.startsWith(`${productSlug}-`)) {
    descriptorSlug = descriptorSlug.slice(productSlug.length + 1);
  }
  descriptorSlug = descriptorSlug.split('-').filter(Boolean).slice(0, IMAGE_NAME_LIMITS.maxDescriptorWords).join('-');
  descriptorSlug = slugifyFileName(descriptorSlug, IMAGE_NAME_LIMITS.maxDescriptorSlugLength);

  if (!descriptorSlug) {
    return { suggestedName: `${productSlug}-${normalizePosition(position)}`, needsReview: true };
  }
  return { suggestedName: `${productSlug}-${descriptorSlug}`, needsReview: Boolean(needsReview) };
}

function normalizePosition(position) {
  const value = Math.trunc(Number(position));
  return Number.isFinite(value) && value > 0 ? Math.min(value, IMAGE_NAME_LIMITS.maxPosition) : 1;
}

/**
 * Pairs response items with the requested image IDs. Never relies on order:
 * unknown IDs are dropped, the first item wins for duplicated IDs, and
 * requested IDs without an item are reported as missing.
 *
 * @template {{ imageId?: unknown }} T
 * @param {string[]} requestedIds
 * @param {unknown} items
 * @returns {{ matched: Map<string, T>, missingIds: string[], unknownCount: number, duplicateCount: number }}
 */
export function matchItemsById(requestedIds, items) {
  const requested = new Set(requestedIds);
  const matched = new Map();
  let unknownCount = 0;
  let duplicateCount = 0;

  for (const item of Array.isArray(items) ? items : []) {
    const id = item && typeof item === 'object' ? item.imageId : undefined;
    if (typeof id !== 'string' || !requested.has(id)) {
      unknownCount += 1;
    } else if (matched.has(id)) {
      duplicateCount += 1;
    } else {
      matched.set(id, item);
    }
  }

  return {
    matched,
    missingIds: requestedIds.filter((id) => !matched.has(id)),
    unknownCount,
    duplicateCount,
  };
}

/** Fills {{productName}} in the user's prompt template. */
export function renderPromptTemplate(template, productName) {
  return String(template).replace(/\{\{\s*productName\s*\}\}/g, productName);
}
