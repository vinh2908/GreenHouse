import { useTranslation, fs } from '@/hooks/use-i18n';
import { Stack, useRouter, router } from 'expo-router';
import React, { Component, useEffect, type ReactNode } from 'react';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClientProvider, focusManager } from '@tanstack/react-query';
import { queryClient } from '@/services/query-client';
import Toast from 'react-native-toast-message';
import { AppState, TouchableOpacity, View, Text, ScrollView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X, CheckCircle2, AlertTriangle, Bell } from 'lucide-react-native';
import { create } from 'zustand';
import * as SplashScreen from 'expo-splash-screen';
import '../global.css';
import { useSocketConnection, useNotificationSocket } from '@/hooks/use-socket';
import { AppAlertHost } from '@/components/common/app-alert';
import { useLiveGps } from '@/hooks/use-live-gps';
import { useOfflineSync } from '@/hooks/use-offline';
import { useIncomingCallListener } from '@/hooks/use-incoming-call';
import { useCallKeep } from '@/hooks/use-callkeep';
import { IncomingCallModal } from '@/components/common/incoming-call-modal';
import { StringeeHost } from '@/components/common/stringee-host';
import { useSosBackupListener } from '@/hooks/use-sos-backup';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import { SosBackupPopup } from '@/components/common/sos-backup-popup';
import { SosCustomerDecisionPopup } from '@/components/common/sos-customer-decision-popup';
import { InitialPermissionsModal } from '@/components/common/initial-permissions-modal';
import { useBackgroundGps } from '@/hooks/use-background-gps';
import { useAuthStore } from '@/stores/auth.store';
import { useSettingsStore } from '@/stores/settings.store';
import { translate } from '@/services/i18n';
import { COLORS, PALETTE, useThemeColors } from '@/components/ui';
import { takePendingToastRoute } from '@/services/toast-navigation';

// Do not hold native splash synchronously — let React draw the animated Splash directly
SplashScreen.hideAsync().catch(() => {});

class RootErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; error: Error | null }
> {
  state = { hasError: false, error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: any) {
    console.error('[Startup] CRITICAL RootErrorBoundary caught render error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      // B27 & M-24: Màn lỗi root thân thiện, không in raw stack trace, hỗ trợ Thử lại / Về trang chủ
      const lang = useSettingsStore.getState().language || 'vi';
      const isEn = lang === 'en';
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: '#FEF2F2',
            padding: 24,
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 32,
              backgroundColor: '#FEE2E2',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 16,
            }}
          >
            <AlertTriangle size={32} color="#DC2626" />
          </View>
          <Text
            style={{
              fontSize: fs(18),
              fontWeight: 'bold',
              color: '#991B1B',
              marginBottom: 8,
              textAlign: 'center',
            }}
          >
            {translate(lang, 'root_error_title')}
          </Text>
          <Text
            style={{
              fontSize: fs(14),
              color: '#4B5563',
              marginBottom: 24,
              textAlign: 'center',
              lineHeight: 20,
            }}
          >
            {isEn
              ? 'An unexpected error occurred. Please try again or return to the home screen.'
              : 'Đã xảy ra sự cố trong quá trình hiển thị. Vui lòng thử lại hoặc quay về trang chủ.'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => this.setState({ hasError: false, error: null })}
              style={{
                paddingVertical: 12,
                paddingHorizontal: 20,
                backgroundColor: '#DC2626',
                borderRadius: 10,
              }}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: fs(14) }}>
                {isEn ? 'Try again' : 'Thử lại'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => {
                this.setState({ hasError: false, error: null });
                router.replace('/');
              }}
              style={{
                paddingVertical: 12,
                paddingHorizontal: 20,
                backgroundColor: '#FFFFFF',
                borderRadius: 10,
                borderWidth: 1,
                borderColor: '#E5E7EB',
              }}
            >
              <Text style={{ color: '#374151', fontWeight: '600', fontSize: fs(14) }}>
                {isEn ? 'Home' : 'Về trang chủ'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }
    return this.props.children;
  }
}

// toastConfig / ToastCard state below uses shared queryClient from @/services/query-client

// react-native-toast-message keeps the toast state, but its slide animation is not drawn on
// Android here: the card stays invisible while shown and frozen on screen (untouchable) once
// hidden. So the config only mirrors the state, and ToastCard renders it outside the library.
type ToastState = {
  isVisible: boolean;
  type: string;
  text1?: string;
  text2?: string;
  hide: () => void;
};

const useToastStore = create<{ toast: ToastState | null }>(() => ({ toast: null }));

const ToastBridge = ({ isVisible, type, text1, text2, hide }: ToastState) => {
  useEffect(() => {
    useToastStore.setState({ toast: { isVisible, type, text1, text2, hide } });
  }, [isVisible, type, text1, text2, hide]);
  return null;
};

const toastConfig = {
  success: (props: any) => <ToastBridge {...props} type="success" />,
  error: (props: any) => <ToastBridge {...props} type="error" />,
  info: (props: any) => <ToastBridge {...props} type="info" />,
};

function ToastCard() {
  const tc = useThemeColors();
  const toast = useToastStore(s => s.toast);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  if (!toast?.isVisible) return null;

  const { type, text1, text2, hide } = toast;
  // B10: chạm vào Toast → mở đúng màn hình của thông báo (nếu có route);
  // Toast không có route thì chạm vào không làm gì (không lỗi).
  const handlePress = () => {
    const route = takePendingToastRoute();
    if (route) {
      hide();
      router.push(route as never);
    }
  };
  // B19: toast dùng đúng màu hệ thống COLORS.success/error
  const borderColor =
    type === 'success' ? COLORS.success : type === 'error' ? COLORS.error : COLORS.secondary;
  const iconBackground =
    type === 'success'
      ? COLORS.successLight
      : type === 'error'
        ? COLORS.errorLight
        : COLORS.secondaryLight;
  const renderIcon = () => {
    if (type === 'success') return <CheckCircle2 size={20} color={COLORS.primaryDark} />;
    if (type === 'error') return <AlertTriangle size={20} color="#DC2626" />;
    return <Bell size={20} color="#2563EB" />;
  };
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: (Platform.OS === 'web' ? 'fixed' : 'absolute') as any,
        top: insets.top + 10,
        left: 0,
        right: 0,
        alignItems: 'center',
        zIndex: 999999,
      }}
    >
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={handlePress}
        style={{
          width: '90%',
          maxWidth: Platform.OS === 'web' ? 640 : undefined,
          backgroundColor: tc.surface,
          borderRadius: 14,
          paddingVertical: 14,
          paddingHorizontal: 14,
          flexDirection: 'row',
          alignItems: 'center',
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.1,
          shadowRadius: 5,
          elevation: 4,
          borderWidth: 1,
          borderColor: type === 'info' ? '#DBEAFE' : type === 'error' ? '#FECACA' : '#BBF7D0',
        }}
      >
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: 14,
            backgroundColor: iconBackground,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 11,
          }}
        >
          {renderIcon()}
        </View>
        <View style={{ flex: 1, paddingRight: 8 }}>
          {text1 ? (
            <Text style={{ fontWeight: '800', fontSize: fs(14.5), color: tc.text }}>{text1}</Text>
          ) : null}
          {text2 ? (
            <Text
              style={{ fontSize: fs(12.5), color: tc.textSecondary, marginTop: 4, lineHeight: 18 }}
              numberOfLines={3}
            >
              {text2}
            </Text>
          ) : null}
        </View>
        <TouchableOpacity
          activeOpacity={0.6}
          onPress={hide}
          hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
          style={{ padding: 4 }}
        >
          <X size={20} color="#9ca3af" />
        </TouchableOpacity>
      </TouchableOpacity>
    </View>
  );
}

const AuthenticatedServices = React.memo(function AuthenticatedServices() {
  useEffect(() => {
    console.warn('[Startup] 2a. AuthenticatedServices mounting hooks...');
    console.warn('[Startup] 2b. AuthenticatedServices hooks mounted cleanly');
  }, []);
  useSocketConnection();
  useNotificationSocket();
  useLiveGps();
  useBackgroundGps();
  useIncomingCallListener(); // Feature 6: lắng nghe cuộc gọi thoại đến
  useCallKeep(); // VoIP/CallKeep: chỉ kích hoạt sau đăng nhập, an toàn với cold start
  useSosBackupListener(); // SOS Backup: popup quyết định cho khách + popup backup cho thợ
  return null;
});

function SocketManager() {
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  useOfflineSync(); // Vòng lặp flush hàng đợi offline an toàn khi chưa đăng nhập
  // S7: mount sớm, không chờ đăng nhập — nếu không, push chạm lúc cold start
  // (trước khi session restore) sẽ không bao giờ được xử lý. Hook tự giữ
  // token registration sau isAuthenticated và giữ response chờ auth sẵn.
  usePushNotifications();
  if (!isAuthenticated) return null;
  return <AuthenticatedServices />;
}

export default function RootLayout() {
  console.warn('[Startup] 1. RootLayout render start');

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', status => {
      focusManager.setFocused(status === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    console.warn('[Startup] 3. RootLayout useEffect mounted');
    let hidden = false;
    const hideSplash = (source: string) => {
      if (hidden) return;
      hidden = true;
      console.warn(`[Startup] Hiding SplashScreen (source: ${source})`);
      SplashScreen.hideAsync().catch(err => {
        console.warn('[Startup] SplashScreen.hideAsync warning:', err);
      });
    };

    // Hard fallback timeout: always hide splash after 3 seconds regardless of auth
    const hardTimeout = setTimeout(() => {
      hideSplash('hard-timeout-3s');
    }, 3000);

    console.warn('[Startup] 4. Triggering loadStoredAuth()...');
    useAuthStore
      .getState()
      .loadStoredAuth()
      .then(() => {
        console.warn('[Startup] 4b. loadStoredAuth() finished, state:', {
          isAuthenticated: useAuthStore.getState().isAuthenticated,
          userId: useAuthStore.getState().user?._id,
        });
      })
      .catch(err => {
        console.error('[Startup] 4b. loadStoredAuth() error:', err);
      })
      .finally(() => {
        clearTimeout(hardTimeout);
        hideSplash('auth-restored');
      });

    return () => {
      clearTimeout(hardTimeout);
    };
  }, []);

  return (
    <RootErrorBoundary>
      <GestureHandlerRootView
        style={{
          flex: 1,
          backgroundColor: Platform.OS === 'web' ? '#EEF4EF' : PALETTE.canvas,
        }}
      >
        <View
          style={{
            flex: 1,
            width: '100%',
            backgroundColor: PALETTE.canvas,
            ...(Platform.OS === 'web'
              ? {
                  maxWidth: 680,
                  alignSelf: 'center',
                  overflow: 'hidden',
                  borderLeftWidth: 1,
                  borderRightWidth: 1,
                  borderColor: PALETTE.border,
                }
              : {}),
          }}
        >
          <QueryClientProvider client={queryClient}>
            <SocketManager />
            <StatusBar style="auto" />
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="index" />
              <Stack.Screen name="(auth)" options={{ headerShown: false }} />
              <Stack.Screen name="(customer)" options={{ headerShown: false }} />
              <Stack.Screen name="(helper)" options={{ headerShown: false }} />
              <Stack.Screen name="notifications" options={{ headerShown: false }} />
              <Stack.Screen name="notification-settings" options={{ headerShown: false }} />
              <Stack.Screen name="edit-profile" options={{ headerShown: false }} />
              <Stack.Screen name="job-detail/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="helper-job-detail/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="helper-profile/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="kyc" options={{ headerShown: false }} />
              <Stack.Screen name="bank-account" options={{ headerShown: false }} />
              <Stack.Screen name="delete-account" options={{ headerShown: false }} />
              <Stack.Screen name="onboarding" options={{ headerShown: false }} />
              <Stack.Screen name="help-center" options={{ headerShown: false }} />
              <Stack.Screen name="support-chat" options={{ headerShown: false }} />
              <Stack.Screen name="policy-insurance" options={{ headerShown: false }} />
              <Stack.Screen name="sos" options={{ headerShown: false }} />
              <Stack.Screen name="sos-tracking/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="chat/[jobId]" options={{ headerShown: false }} />
            </Stack>
            <Toast config={toastConfig} swipeable={false} />
            <ToastCard />
            <AppAlertHost />
            <IncomingCallModal />
            <StringeeHost />
            <SosBackupPopup />
            <SosCustomerDecisionPopup />
            <InitialPermissionsModal />
          </QueryClientProvider>
        </View>
      </GestureHandlerRootView>
    </RootErrorBoundary>
  );
}
