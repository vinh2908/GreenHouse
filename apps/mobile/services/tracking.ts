export interface TrackingPoint {
  lat: number;
  lng: number;
  recorded_at: number;
  accuracy?: number;
}

export interface TrackingEvent {
  job_id: string;
  helper_id: string;
  location: TrackingPoint;
}

export const GPS_FRESH_MS = 30_000;
export const GPS_STALE_MS = 120_000;
// R23 Mục 1: giữ marker cuối trên bản đồ khách tới 10 phút kèm nhãn thời gian, quá 10 phút mới ẩn
export const GPS_MAX_AGE_MS = 10 * 60_000;

export function formatLastSeenAgo(ageMs: number, lang: 'vi' | 'en' = 'vi'): string {
  const safeMs = Math.max(0, ageMs);
  if (safeMs < 60_000) {
    const secs = Math.max(1, Math.floor(safeMs / 1000));
    return lang === 'en' ? `${secs}s ago` : `${secs} giây trước`;
  }
  const mins = Math.max(1, Math.floor(safeMs / 60_000));
  return lang === 'en'
    ? `location ${mins} min${mins > 1 ? 's' : ''} ago`
    : `vị trí cách đây ${mins} phút`;
}

/**
 * Tạo điểm GPS phát lại khi thợ đứng yên (heartbeat 5s): giữ nguyên tọa độ thực
 * cuối cùng nhưng cấp recorded_at mới (> lastEmittedAt) để đi qua dedup client,
 * guard server (< recorded_at) và bộ lọc client khách.
 */
export function createHeartbeatTrackingPoint(
  latest: TrackingPoint | null,
  lastEmittedAt = 0,
  now = Date.now(),
): TrackingPoint | null {
  if (!latest) return null;
  const freshTs = Math.max(now, latest.recorded_at + 1, lastEmittedAt + 1);
  return {
    ...latest,
    recorded_at: freshTs,
  };
}

/** Giữ marker vị trí thợ bên khách tới đủ 10 phút kể cả khi đứng yên / tạm không có fix mới. */
export function shouldKeepCustomerHelperMarker(ageMs: number | null): boolean {
  return ageMs !== null && ageMs <= GPS_MAX_AGE_MS;
}

/** Nhãn banner khi điểm GPS của thợ cũ từ >30s đến <=10 phút (thợ đang đứng yên). */
export function customerStaleBannerText(ageMs: number, lang: 'vi' | 'en' = 'vi'): string {
  const ago = formatLastSeenAgo(ageMs, lang);
  if (lang === 'en') {
    return `Helper stationary · ${ago}`;
  }
  const normalizedAgo = ago.startsWith('vị trí') ? ago : `vị trí cách đây ${ago}`;
  return `Thợ đang đứng yên · ${normalizedAgo}`;
}

export function resolveCustomerTrackingTopBanner(params: {
  status: string;
  title?: string;
  viewerRole: 'customer' | 'helper';
  lang: 'vi' | 'en';
  socketConnected: boolean;
  helperPos: { lat: number; lng: number; recorded_at: number } | null;
  hadHelperPos: boolean;
  helperAgeMs: number | null;
}): string {
  const { status, title, viewerRole, lang, socketConnected, helperPos, hadHelperPos, helperAgeMs } =
    params;
  if (status !== 'helper_on_the_way') {
    return title || trackingTitle(status, viewerRole, lang);
  }
  if (viewerRole === 'customer') {
    if (!helperPos) {
      if (
        !socketConnected ||
        hadHelperPos ||
        (helperAgeMs !== null && helperAgeMs > GPS_MAX_AGE_MS)
      ) {
        return lang === 'en'
          ? 'Helper GPS connection lost, retrying…'
          : 'Đã mất kết nối GPS thợ, đang thử lại…';
      }
      return lang === 'en' ? 'Waiting for helper location…' : 'Đang chờ vị trí thợ…';
    }
    if (
      helperAgeMs !== null &&
      helperAgeMs > GPS_FRESH_MS &&
      shouldKeepCustomerHelperMarker(helperAgeMs)
    ) {
      return customerStaleBannerText(helperAgeMs, lang);
    }
  }
  return trackingTitle(status, viewerRole, lang);
}

export function validCoordinate(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    Math.abs(lng) <= 180
  );
}

export function acceptTrackingEvent(
  event: TrackingEvent,
  jobId: string,
  helperId?: string,
  previous?: TrackingPoint | null,
  now = Date.now(),
): boolean {
  const point = event?.location;
  return (
    event?.job_id === jobId &&
    (!helperId || event.helper_id === helperId) &&
    !!point &&
    validCoordinate(point.lat, point.lng) &&
    Number.isFinite(point.recorded_at) &&
    point.recorded_at <= now + 10_000 &&
    now - point.recorded_at <= GPS_MAX_AGE_MS &&
    (point.accuracy == null ||
      (Number.isFinite(point.accuracy) && point.accuracy >= 0 && point.accuracy <= 100)) &&
    (!previous || point.recorded_at > previous.recorded_at)
  );
}

export function trackingTitle(status: string, role: 'customer' | 'helper', lang = 'vi'): string {
  if (lang === 'en') {
    if (status === 'helper_on_the_way')
      return role === 'helper' ? 'Moving towards customer' : 'Moving towards you';
    if (status === 'helper_arrived')
      return role === 'helper' ? 'Arrived at destination' : 'Helper arrived at meeting point';
    if (status === 'in_progress') return 'Job in progress';
    if (status === 'confirmed') return 'Order accepted — preparing';
    return 'Work meeting location';
  }
  if (status === 'helper_on_the_way')
    return role === 'helper' ? 'Đang di chuyển đến khách' : 'Đang di chuyển đến bạn';
  if (status === 'helper_arrived')
    return role === 'helper' ? 'Đã tới điểm hẹn' : 'Thợ đã đến điểm hẹn';
  if (status === 'in_progress') return 'Đang thực hiện công việc';
  if (status === 'confirmed') return 'Đã nhận đơn — chuẩn bị đi';
  return 'Vị trí điểm hẹn làm việc';
}
