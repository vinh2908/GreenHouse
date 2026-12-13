// Shared helper for preparing issue photos, mapping AI Vision slugs to services,
// and formatting unified user-facing unavailability reasons across Home & Booking.

export const MAX_ISSUE_PHOTO_BASE64_LEN = 7_500_000;

export const ISSUE_PHOTO_SLUG_ALIAS: Record<string, string[]> = {
  plumbing: ['plumber', 'plumbing'],
  plumber: ['plumber', 'plumbing'],
  deep_cleaning: ['deep_cleaning', 'house_cleaning'],
  house_cleaning: ['deep_cleaning', 'house_cleaning'],
  housekeeping_daily: ['housekeeping_hourly'],
  housekeeping_periodic: ['housekeeping_hourly'],
  appliance: ['electrician', 'ac_repair'],
  locksmith: ['handyman', 'electrician'],
};

export interface ServiceCatalogLike {
  _id: string;
  slug: string;
  name?: string;
  name_en?: string;
  base_price_min?: number;
  fixed_price?: number;
}

export type PreparedIssuePhotoResult =
  | { ok: true; base64: string; mimeType: string }
  | { ok: false; error: 'too_large' | 'read_failed' };

/** Maps AI Vision suggested_service_slug to a real catalog service via alias table. */
export function matchSuggestedServiceFromPhoto<T extends ServiceCatalogLike>(
  suggestedSlug: string | null | undefined,
  services: T[] | undefined,
): T | undefined {
  if (!suggestedSlug || !Array.isArray(services) || services.length === 0) return undefined;
  const candidates = ISSUE_PHOTO_SLUG_ALIAS[suggestedSlug] ?? [suggestedSlug];
  return services.find(s => candidates.includes(s.slug));
}

/** Formats consistent bilingual reason messages when AI Vision photo analysis cannot run. */
export function formatAiPhotoUnavailableReason(
  reason: string | undefined,
  lang: 'vi' | 'en',
  fallbackMessage?: string,
): string | undefined {
  if (reason === 'no_api_key') {
    return lang === 'en'
      ? 'AI analysis is not configured yet (no API key). The photo is attached; please describe the issue briefly.'
      : 'Tính năng chưa khả dụng (chưa cấu hình AI). Ảnh đã được đính kèm, bạn vui lòng mô tả ngắn gọn giúp mình nhé!';
  }
  if (reason === 'invalid_image') {
    return lang === 'en'
      ? 'The issue photo is invalid. Please retake a clearer photo.'
      : 'Ảnh sự cố không hợp lệ. Vui lòng chụp lại ảnh rõ hơn.';
  }
  if (reason === 'unsupported') {
    return lang === 'en'
      ? 'This image format is not supported for AI analysis. Please use JPG, PNG or WEBP.'
      : 'Định dạng ảnh chưa được hỗ trợ phân tích. Vui lòng dùng ảnh JPG, PNG hoặc WEBP.';
  }
  return fallbackMessage;
}

/**
 * Reads an issue photo URI into normalized base64 + mimeType across Data URLs,
 * native Android/iOS FileSystem (with content:// copy fallback), and Web blob canvas resize.
 */
export async function prepareIssuePhotoPayload(
  targetUri: string,
  initialBase64?: string | null,
  initialMimeType?: string,
): Promise<PreparedIssuePhotoResult> {
  if (!targetUri || !targetUri.trim()) {
    return { ok: false, error: 'read_failed' };
  }

  let base64: string | undefined = initialBase64 ?? undefined;
  let mimeType = initialMimeType || 'image/jpeg';

  // 1. Data URL (e.g. from web paste/picker)
  if (!base64 && targetUri.startsWith('data:')) {
    const parts = targetUri.split(',');
    base64 = parts[1];
    const matchMime = parts[0].match(/:(.*?);/);
    if (matchMime) mimeType = matchMime[1];
  }

  let platformOs: string = 'web';
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    platformOs = require('react-native')?.Platform?.OS ?? 'web';
  } catch {
    platformOs = typeof (globalThis as any).document !== 'undefined' ? 'web' : 'node';
  }

  // 2. Native FileSystem read with content:// cache copy fallback on Android
  if (!base64 && platformOs !== 'web' && platformOs !== 'node') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const FileSystem = require('expo-file-system/legacy');
      if (FileSystem?.readAsStringAsync) {
        try {
          base64 = await FileSystem.readAsStringAsync(targetUri, {
            encoding: FileSystem.EncodingType.Base64,
          });
        } catch {
          if (FileSystem.copyAsync && FileSystem.cacheDirectory) {
            const tmpPath = `${FileSystem.cacheDirectory}ai_issue_${Date.now()}.jpg`;
            await FileSystem.copyAsync({ from: targetUri, to: tmpPath });
            base64 = await FileSystem.readAsStringAsync(tmpPath, {
              encoding: FileSystem.EncodingType.Base64,
            });
            mimeType = 'image/jpeg';
          }
        }
      }
    } catch {
      /* ignore and fall through to fetch */
    }
  }

  // 3. Web blob URI / fetch fallback + canvas resize down to <= 1280px
  if (!base64 && typeof fetch !== 'undefined') {
    try {
      const resp = await fetch(targetUri);
      const blob = await resp.blob();
      if (blob.type) mimeType = blob.type;
      const doc = (globalThis as any).document;
      const WinImage = (globalThis as any).Image;
      if (platformOs === 'web' && doc && WinImage) {
        base64 = await new Promise<string>((resolve, reject) => {
          const url = URL.createObjectURL(blob);
          const img = new WinImage();
          img.onload = () => {
            try {
              const maxDim = 1280;
              let w = img.width || 800;
              let h = img.height || 600;
              if (w > maxDim || h > maxDim) {
                const ratio = Math.min(maxDim / w, maxDim / h);
                w = Math.round(w * ratio);
                h = Math.round(h * ratio);
              }
              const canvas = doc.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, 0, 0, w, h);
              const dataUrl: string = canvas.toDataURL('image/jpeg', 0.75);
              mimeType = 'image/jpeg';
              URL.revokeObjectURL(url);
              resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl);
            } catch (e) {
              URL.revokeObjectURL(url);
              reject(e);
            }
          };
          img.onerror = (e: unknown) => {
            URL.revokeObjectURL(url);
            reject(e);
          };
          img.src = url;
        });
      } else {
        base64 = await new Promise<string>((resolve, reject) => {
          const reader = new (globalThis as any).FileReader();
          reader.onloadend = () => {
            const resStr = (reader.result as string) || '';
            resolve(resStr.includes(',') ? resStr.split(',')[1] : resStr);
          };
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }
    } catch {
      /* ignore */
    }
  }

  if (!base64) {
    return { ok: false, error: 'read_failed' };
  }

  if (base64.length > MAX_ISSUE_PHOTO_BASE64_LEN) {
    return { ok: false, error: 'too_large' };
  }

  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
    mimeType = 'image/jpeg';
  }

  return { ok: true, base64, mimeType };
}
