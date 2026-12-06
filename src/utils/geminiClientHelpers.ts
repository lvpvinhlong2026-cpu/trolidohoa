export const STORAGE_KEYS_ID = 'tro_li_do_hoa_gemini_keys';
export const STORAGE_MODEL_ID = 'tro_li_do_hoa_working_model';

export const INVALID_LEGACY_MODELS = new Set([
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
]);

export const DEFAULT_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3-flash-preview',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
];

/**
 * Đọc danh sách API Key Gemini đã lưu trong localStorage (hỗ trợ cả key từ web chính).
 */
export function readStoredApiKeys(): string {
  try {
    const primary = localStorage.getItem(STORAGE_KEYS_ID);
    if (primary && primary.trim()) return primary;
    return (
      localStorage.getItem('gemini_api_key') ||
      localStorage.getItem('lvp_gemini_api_key') ||
      ''
    );
  } catch {
    return '';
  }
}

/**
 * Kiểm tra xem API Key thuộc Google Cloud Project không hỗ trợ Free Tier.
 */
export function isFreeTierUnavailableError(msg: string): boolean {
  return /free tier is not available|project-unavailable|set up billing/i.test(msg);
}

/**
 * Kiểm tra xem thông báo lỗi có phải do hết quota / giới hạn tốc độ (HTTP 429) hoặc project chưa mở Free Tier.
 */
export function isQuotaError(msg: string): boolean {
  return (
    /(?:quota|rate limit|exceeded|resource_exhausted|\b429\b)/i.test(msg) ||
    isFreeTierUnavailableError(msg)
  );
}

/**
 * Chuyển thời gian chờ từ thông báo Google (vd: "9h16m20.13s") sang tiếng Việt dễ đọc.
 */
export function formatRetryWaitVietnamese(raw: string): string | null {
  const m = raw.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i);
  if (!m) return null;

  const hours = m[1] ? parseInt(m[1], 10) : 0;
  const minutes = m[2] ? parseInt(m[2], 10) : 0;
  const seconds = m[3] ? Math.ceil(parseFloat(m[3])) : 0;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} giờ`);
  if (minutes > 0) parts.push(`${minutes} phút`);
  if (parts.length === 0 && seconds > 0) parts.push(`${seconds} giây`);

  return parts.length > 0 ? parts.join(' ') : null;
}

/**
 * Chuẩn hóa thông báo lỗi Gemini thân thiện cho người dùng, gắn cờ quota để hiển thị nút nhập key dự phòng.
 */
export function formatFriendlyGeminiError(raw: string): { message: string; isQuota: boolean } {
  if (isFreeTierUnavailableError(raw)) {
    return {
      isQuota: true,
      message:
        'API Key hiện tại thuộc Google Cloud Project chưa được bật gói miễn phí (Free Tier is not available for this project). ' +
        'Vui lòng bấm "Lấy API Key miễn phí" để tạo Key ở tài khoản/project Google AI Studio mới (hoặc bật Billing), rồi dán vào ô "API Key".',
    };
  }
  if (isQuotaError(raw)) {
    const wait = formatRetryWaitVietnamese(raw);
    const waitNote = wait ? ` — dự kiến hồi lại sau khoảng ${wait}` : '';
    return {
      isQuota: true,
      message:
        `API Key hiện tại đã hết hạn mức miễn phí trong ngày trên các model Gemini (Free Tier: ~20 lượt/ngày/model)${waitNote}. ` +
        'Vui lòng dán thêm API Key dự phòng (từ tài khoản Google khác, mỗi dòng 1 key) hoặc thử lại sau.',
    };
  }
  return { isQuota: false, message: raw };
}

function getModelSortTier(name: string): number {
  if (/gemini/i.test(name) && /flash/i.test(name)) return 0;
  if (/gemini/i.test(name)) return 1;
  return 2;
}

/**
 * Tự động dò các model khả dụng khác từ Google Generative Language API (bao gồm cả Gemma 3 dự phòng).
 */
export async function discoverDirectModels(
  apiKey: string,
  exclude: Set<string>,
  limit = 6
): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      { signal: controller.signal }
    );
    if (!resp.ok) return [];
    const json = await resp.json();
    const list = Array.isArray(json?.models) ? json.models : [];

    return list
      .filter(
        (m: any) =>
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          typeof m?.name === 'string' &&
          /(?:gemini|gemma-3-(?:27b|12b)-it)/i.test(m.name) &&
          !/embedding|imagen|veo|tts|aqa|robotics|computer-use|audio|live|deep-research|nano/i.test(
            m.name
          )
      )
      .map((m: any) => String(m.name).replace(/^models\//, ''))
      .filter((name: string) => !INVALID_LEGACY_MODELS.has(name) && !exclude.has(name))
      .sort((a: string, b: string) => {
        const tierDiff = getModelSortTier(a) - getModelSortTier(b);
        if (tierDiff !== 0) return tierDiff;
        return b.localeCompare(a, undefined, { numeric: true });
      })
      .slice(0, limit);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
