// apps/mobile/components/common/custom-tab-bar.tsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, View, Text, Platform, StyleSheet, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Home, Clock, MessageSquare, User, Plus, Briefcase, TrendingUp } from 'lucide-react-native';
import { COLORS, PALETTE, SHADOWS, TABULAR_NUMS, useThemeColors } from '@/components/ui';
import { useTranslation, fs } from '@/hooks/use-i18n';
import { useConversations } from '@/hooks/use-api';
import { useReduceMotion } from '@/components/common/motion';
import { ScalePressable } from '@/components/common/scale-pressable';
import { lightImpact } from '@/services/haptics';

interface CustomTabBarProps {
  state: any;
  descriptors: any;
  navigation: any;
  mode?: 'customer' | 'helper';
}

// Các route không bao giờ hiện trên tab bar — chỉ mở bằng router.push từ
// màn hình khác (vd Thợ yêu thích mở từ màn Tài khoản).
// Kiểm tra theo TÊN route trước: chắc chắn trên mọi nền tảng, kể cả web nơi
// options.href đôi khi không được resolve đúng lúc render tab bar.
const HIDDEN_TAB_ROUTES: ReadonlySet<string> = new Set([
  'notifications',
  'favorites',
  'vouchers',
  'services',
]);

export function CustomTabBar({
  state,
  descriptors,
  navigation,
  mode = 'customer',
}: CustomTabBarProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const tc = useThemeColors();
  const { width } = useWindowDimensions();
  const { data: conversations } = useConversations();
  const reduceMotion = useReduceMotion();
  const [barWidth, setBarWidth] = useState(0);
  const slideX = useRef(new Animated.Value(0)).current;
  const centerBreath = useRef(new Animated.Value(1)).current;

  const visibleRoutes = useMemo(
    () =>
      state.routes.filter((r: any) => {
        const opts = descriptors[r.key]?.options;
        return !HIDDEN_TAB_ROUTES.has(r.name) && opts?.href !== null;
      }),
    [state.routes, descriptors],
  );

  const activeVisibleIndex = useMemo(() => {
    const activeRouteKey = state.routes[state.index]?.key;
    return visibleRoutes.findIndex((r: any) => r.key === activeRouteKey);
  }, [state.routes, state.index, visibleRoutes]);

  const activeIsCenter =
    mode === 'customer' && visibleRoutes[activeVisibleIndex]?.name === 'booking';

  useEffect(() => {
    if (barWidth <= 0 || activeVisibleIndex < 0 || visibleRoutes.length === 0) return;
    const innerWidth = Math.max(0, barWidth - 8);
    const slotW = innerWidth / visibleRoutes.length;
    const targetX = 4 + activeVisibleIndex * slotW + (slotW - 36) / 2;
    if (reduceMotion) {
      slideX.setValue(targetX);
    } else {
      Animated.spring(slideX, {
        toValue: targetX,
        friction: 8,
        tension: 130,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }
  }, [barWidth, activeVisibleIndex, visibleRoutes.length, reduceMotion, slideX]);

  useEffect(() => {
    if (reduceMotion || mode !== 'customer') {
      centerBreath.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(centerBreath, {
          toValue: 1.05,
          duration: 1300,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(centerBreath, {
          toValue: 1,
          duration: 1300,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [centerBreath, reduceMotion, mode]);

  const unreadMessagesCount = useMemo(() => {
    if (!Array.isArray(conversations)) return 0;
    return conversations.reduce((sum: number, c: any) => sum + (Number(c.unread_count) || 0), 0);
  }, [conversations]);

  // Tính toán kích thước co giãn theo bề rộng màn hình (360px, 390px, 412px, desktop)
  const isNarrow = width < 375; // màn hẹp như 360px
  const isTabletOrDesktop = width > 430;

  const dims = useMemo(() => {
    if (isNarrow) {
      return {
        tabFontSize: 10.5,
        iconSize: 20,
        centerIconWrapperSize: 44,
        centerIconInnerSize: 22,
        centerButtonTop: -18,
        letterSpacing: -0.3,
        tabBarHeight: Platform.OS === 'ios' ? 84 : 68,
      };
    }
    if (isTabletOrDesktop) {
      return {
        tabFontSize: 12,
        iconSize: 22,
        centerIconWrapperSize: 52,
        centerIconInnerSize: 25,
        centerButtonTop: -21,
        letterSpacing: -0.1,
        tabBarHeight: Platform.OS === 'ios' ? 88 : 72,
      };
    }
    // Mặc định (375px - 430px, gồm 390px, 412px)
    return {
      tabFontSize: 11.5,
      iconSize: 21,
      centerIconWrapperSize: 48,
      centerIconInnerSize: 24,
      centerButtonTop: -20,
      letterSpacing: -0.2,
      tabBarHeight: Platform.OS === 'ios' ? 86 : 70,
    };
  }, [isNarrow, isTabletOrDesktop]);

  return (
    <View style={[styles.container, { backgroundColor: tc.surface }]}>
      <View
        onLayout={e => setBarWidth(e.nativeEvent.layout.width)}
        style={[
          styles.tabBar,
          { backgroundColor: tc.surface, borderTopColor: 'rgba(15, 23, 42, 0.06)' },
          {
            height:
              Platform.OS === 'web'
                ? (`calc(${dims.tabBarHeight}px + env(safe-area-inset-bottom, 0px))` as any)
                : dims.tabBarHeight,
            paddingBottom:
              Platform.OS === 'web'
                ? (`max(6px, env(safe-area-inset-bottom, 0px))` as any)
                : Platform.OS === 'ios'
                  ? 24
                  : 8,
          },
        ]}
      >
        {/* Sliding emerald top indicator bar */}
        {barWidth > 0 && activeVisibleIndex >= 0 && !activeIsCenter && (
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: 36,
              height: 3,
              borderBottomLeftRadius: 3,
              borderBottomRightRadius: 3,
              backgroundColor: PALETTE.brand,
              transform: [{ translateX: slideX }],
            }}
          />
        )}
        {state.routes.map((route: any, index: number) => {
          // Bỏ qua các màn hình ẩn — theo tên route trước (chắc chắn trên mọi
          // nền tảng), rồi mới theo options.href === null.
          const { options } = descriptors[route.key];
          if (HIDDEN_TAB_ROUTES.has(route.name) || options.href === null) return null;

          const isFocused = state.index === index;
          const isCenterButton = mode === 'customer' && route.name === 'booking';

          const onPress = () => {
            // B20: rung nhẹ khi chuyển tab (chỉ khi chuyển sang tab khác)
            if (!isFocused) void lightImpact();
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });

            if (!event.defaultPrevented) {
              if (Platform.OS === 'web') {
                // Tránh điều hướng lặp lại làm hỏng lịch sử / Safari blank tab
                if (isFocused) return;
                // Điều hướng an toàn trong app trên Web: luôn chuyển trang đích xác,
                // không bao giờ mở about:srcdoc hoặc khung trống
                if (route.name === 'home') {
                  router.push('/(customer)/home');
                } else if (route.name === 'jobs') {
                  router.push(mode === 'helper' ? '/(helper)/jobs' : '/(customer)/jobs');
                } else if (route.name === 'booking') {
                  router.push('/(customer)/booking');
                } else if (route.name === 'messages') {
                  router.push(mode === 'helper' ? '/(helper)/messages' : '/(customer)/messages');
                } else if (route.name === 'profile') {
                  router.push(mode === 'helper' ? '/(helper)/profile' : '/(customer)/profile');
                } else if (route.name === 'dashboard') {
                  router.push('/(helper)/dashboard');
                } else if (route.name === 'earnings') {
                  router.push('/(helper)/earnings');
                } else {
                  navigation.navigate(route.name);
                }
              } else {
                if (!isFocused) {
                  navigation.navigate(route.name);
                }
              }
            }
          };

          // ── Nút Đăng việc nổi bật ở giữa (Center Action Button) ───────
          if (isCenterButton) {
            return (
              <View key={route.key} style={styles.centerTabContainer}>
                <ScalePressable
                  activeScale={0.92}
                  onPress={onPress}
                  style={[styles.centerButton, { top: dims.centerButtonTop }]}
                >
                  <Animated.View
                    style={[
                      styles.centerIconWrapper,
                      {
                        width: dims.centerIconWrapperSize,
                        height: dims.centerIconWrapperSize,
                        borderRadius: dims.centerIconWrapperSize / 2,
                        transform: [{ scale: centerBreath }],
                      },
                    ]}
                  >
                    <Plus size={dims.centerIconInnerSize} color="#FFFFFF" strokeWidth={3} />
                  </Animated.View>
                  <Text
                    style={[
                      styles.centerLabel,
                      {
                        fontSize: fs(dims.tabFontSize),
                        letterSpacing: dims.letterSpacing,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {t('tab_booking')}
                  </Text>
                </ScalePressable>
              </View>
            );
          }

          // ── Các tab thông thường ─────────────────────────────────────
          let label = options.title !== undefined ? options.title : route.name;
          if (route.name === 'home') label = t('tab_home');
          if (route.name === 'jobs')
            label = mode === 'helper' ? t('tab_helper_jobs') : t('tab_activity');
          if (route.name === 'messages') label = t('tab_messages');
          if (route.name === 'profile') label = t('tab_account');
          if (route.name === 'dashboard') label = t('tab_overview');
          if (route.name === 'earnings') label = t('tab_earnings');

          const iconColor = isFocused ? PALETTE.brandDeep : PALETTE.inkMuted;
          const iconSize = dims.iconSize;

          const renderIcon = () => {
            switch (route.name) {
              case 'home':
                return (
                  <Home size={iconSize} color={iconColor} strokeWidth={isFocused ? 2.25 : 1.8} />
                );
              case 'jobs':
                return mode === 'helper' ? (
                  <Briefcase
                    size={iconSize}
                    color={iconColor}
                    strokeWidth={isFocused ? 2.25 : 1.8}
                  />
                ) : (
                  <Clock size={iconSize} color={iconColor} strokeWidth={isFocused ? 2.25 : 1.8} />
                );
              case 'messages':
                return (
                  <MessageSquare
                    size={iconSize}
                    color={iconColor}
                    strokeWidth={isFocused ? 2.25 : 1.8}
                  />
                );
              case 'profile':
                return (
                  <User size={iconSize} color={iconColor} strokeWidth={isFocused ? 2.25 : 1.8} />
                );
              case 'dashboard':
                return (
                  <Home size={iconSize} color={iconColor} strokeWidth={isFocused ? 2.25 : 1.8} />
                );
              case 'earnings':
                return (
                  <TrendingUp
                    size={iconSize}
                    color={iconColor}
                    strokeWidth={isFocused ? 2.25 : 1.8}
                  />
                );
              default:
                return <Home size={iconSize} color={iconColor} strokeWidth={1.8} />;
            }
          };

          return (
            <ScalePressable
              key={route.key}
              activeScale={0.93}
              onPress={onPress}
              style={styles.tabItem}
            >
              <View
                style={{
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: isFocused ? PALETTE.brandSoft : 'transparent',
                }}
              >
                {renderIcon()}
                {route.name === 'messages' && unreadMessagesCount > 0 && (
                  <View
                    style={{
                      position: 'absolute',
                      top: -2,
                      right: 2,
                      backgroundColor: COLORS.error,
                      borderRadius: 999,
                      minWidth: 16,
                      height: 16,
                      paddingHorizontal: 4,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderWidth: 1.5,
                      borderColor: '#FFFFFF',
                    }}
                  >
                    <Text
                      style={{
                        color: '#FFFFFF',
                        fontSize: fs(9.5),
                        fontWeight: '800',
                        lineHeight: 11,
                        ...TABULAR_NUMS,
                      }}
                    >
                      {unreadMessagesCount > 99 ? '99+' : unreadMessagesCount}
                    </Text>
                  </View>
                )}
              </View>
              <Text
                style={[
                  styles.tabLabel,
                  {
                    fontSize: fs(dims.tabFontSize),
                    letterSpacing: dims.letterSpacing,
                    color: isFocused ? PALETTE.brandDeep : PALETTE.inkSecondary,
                    fontWeight: isFocused ? '700' : '600',
                  },
                ]}
                numberOfLines={1}
              >
                {label}
              </Text>
            </ScalePressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: (Platform.OS === 'web' ? 'fixed' : 'absolute') as any,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'transparent',
    alignItems: 'center',
    zIndex: 999,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: PALETTE.border,
    paddingBottom: Platform.OS === 'ios' ? 24 : 8,
    paddingTop: 6,
    paddingHorizontal: 4,
    maxWidth: 680,
    width: '100%',
    ...SHADOWS.sticky,
  },
  tabItem: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  tabLabel: {
    fontSize: fs(10),
    lineHeight: 15,
    marginTop: 1,
    textAlign: 'center',
  },
  centerTabContainer: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  centerButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerIconWrapper: {
    backgroundColor: PALETTE.brand,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#FFFFFF',
    ...SHADOWS.cta,
  },
  centerLabel: {
    fontSize: fs(11.5),
    lineHeight: 15,
    fontWeight: '700',
    color: PALETTE.brandDeep,
    marginTop: 1,
    textAlign: 'center',
  },
});
