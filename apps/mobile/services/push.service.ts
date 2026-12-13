// services/push.service.ts — Đăng ký OS push notification (Expo Push Service).
//
// Trước đây app CHƯA từng nối push: socket NOTIFICATION_NEW chỉ tới khi app đang
// mở + còn kết nối. Khi app bị đóng/nền, server ghi DB + gửi push qua service này
// (API: NotificationsService.sendExpoPush) — user chạm vào push thì deep-link
// bằng utils/notification-route.ts (xem hooks/use-push-notifications.ts).
//
// Mọi hàm đều nuốt lỗi và trả null/false: máy ảo, user từ chối quyền, Expo Go
// (Android SDK 53+ không nhận remote push)... không bao giờ được làm crash/chặn app.
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { useCallStore } from '@/stores/call.store';

let handlerConfigured = false;
let currentRegisteredPushToken: string | null = null;

export function getCurrentPushToken(): string | null {
  return currentRegisteredPushToken;
}

export function setCurrentPushToken(token: string | null): void {
  currentRegisteredPushToken = token;
}

export async function dismissAllPresentedNotifications(): Promise<void> {
  try {
    if (Platform.OS === 'web') return;
    await Notifications.dismissAllNotificationsAsync();
  } catch {
    // ignore
  }
}

function configureForegroundHandler() {
  if (handlerConfigured) return;
  handlerConfigured = true;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async notification => {
        const rawData = (notification?.request?.content?.data ?? {}) as Record<string, unknown>;
        if (rawData?.type === 'incoming_call' && AppState.currentState === 'active') {
          const sessionId =
            typeof rawData.session_id === 'string'
              ? rawData.session_id
              : typeof rawData.call_id === 'string'
                ? rawData.call_id
                : '';
          const jobId = typeof rawData.job_id === 'string' ? rawData.job_id : '';
          const callerId = typeof rawData.caller_id === 'string' ? rawData.caller_id : '';
          if (sessionId && jobId && !useCallStore.getState().incoming) {
            useCallStore.getState().setIncoming({
              session_id: sessionId,
              job_id: jobId,
              caller_id: callerId,
            });
          }
          // App đang mở: đã có IncomingCallModal đổ chuông trực tiếp, không hiện chồng banner OS.
          return {
            shouldShowBanner: false,
            shouldShowList: false,
            shouldPlaySound: false,
            shouldSetBadge: false,
          };
        }
        return {
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        };
      },
    });
  } catch (err) {
    console.warn('[PushService] setNotificationHandler error:', err);
  }
}

/**
 * Xin quyền + lấy Expo push token của thiết bị.
 * Trả về null trên web / khi bị từ chối quyền / khi môi trường không hỗ trợ.
 */
export async function registerForPushNotifications(): Promise<string | null> {
  try {
    if (Platform.OS === 'web') return null;
    configureForegroundHandler();

    if (Platform.OS === 'android') {
      try {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'Thông báo GreenHouse',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
          sound: 'default',
          enableVibrate: true,
          showBadge: true,
        });
        await Notifications.setNotificationChannelAsync('incoming-calls', {
          name: 'Cuộc gọi đến GreenHouse',
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 600, 300, 600, 300, 600],
          sound: 'default',
          enableVibrate: true,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          showBadge: true,
        });
      } catch (err) {
        console.warn('[PushService] setNotificationChannelAsync error:', err);
      }
    }

    const current = await Notifications.getPermissionsAsync();
    let status = current.status;
    if (status !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      status = requested.status;
    }
    if (status !== 'granted') {
      console.warn('[PushService] Push permission not granted. Status:', status);
      return null;
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      Constants.easConfig?.projectId ??
      '00bd43d9-3219-4c63-85af-0964f8651091';

    const tokenResponse = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = tokenResponse?.data ?? null;
    if (token) currentRegisteredPushToken = token;
    return token;
  } catch (err: any) {
    console.warn('[PushService] registerForPushNotifications error:', err?.message || err);
    return null;
  }
}

/** Cấu hình cách hiển thị push khi app đang mở (gọi sớm ở root). */
export function configurePushForegroundHandler() {
  if (Platform.OS === 'web') return;
  configureForegroundHandler();
}
