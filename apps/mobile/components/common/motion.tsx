// apps/mobile/components/common/motion.tsx
// Lightweight native-driver animated UI primitives for GreenHouse Mobile & Web.
// Respects reduceMotion setting and avoids Reanimated worklet mismatches across Web/EAS builds.

import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  View,
  Text,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Check, Radar, Sparkles } from 'lucide-react-native';
import { PALETTE, RADII, TABULAR_NUMS } from '@/theme/tokens';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

export function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(v => {
        if (mounted) setReduced(!!v);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', v => {
      if (mounted) setReduced(!!v);
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  return reduced;
}

/** Staggered fade + gentle rise entrance for cards and list rows */
export function FadeInView({
  children,
  delay = 0,
  distance = 12,
  duration = 320,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  distance?: number;
  duration?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduceMotion = useReduceMotion();
  const opacity = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(reduceMotion ? 0 : distance)).current;

  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration,
        delay: Math.min(delay, 320),
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration,
        delay: Math.min(delay, 320),
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [delay, duration, opacity, reduceMotion, translateY]);

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}

/** Smooth horizontal slide transition when stepping between wizard steps */
export function StepSlideView({
  stepKey,
  direction = 1,
  children,
  style,
}: {
  stepKey: number | string;
  direction?: 1 | -1;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const reduceMotion = useReduceMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const isFirst = useRef(true);

  useEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    if (reduceMotion) {
      opacity.setValue(1);
      translateX.setValue(0);
      return;
    }
    opacity.setValue(0);
    translateX.setValue(direction * 22);
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(translateX, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [stepKey, direction, opacity, translateX, reduceMotion]);

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateX }] }]}>
      {children}
    </Animated.View>
  );
}

/** Pulsing emerald radar for 30s Hungarian batch matching state */
export function MatchingRadar({
  applicantCount = 0,
  tierLabel,
  lang = 'vi',
}: {
  applicantCount?: number;
  tierLabel?: string;
  lang?: 'vi' | 'en';
}) {
  const reduceMotion = useReduceMotion();
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;
  const [countdown, setCountdown] = useState(30);

  useEffect(() => {
    const syncSeconds = () => {
      const sec = new Date().getSeconds();
      const rem = 30 - (sec % 30);
      setCountdown(rem === 0 ? 30 : rem);
    };
    syncSeconds();
    const timer = setInterval(syncSeconds, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (reduceMotion) return;
    const makePulse = (val: Animated.Value, delayMs: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delayMs),
          Animated.timing(val, {
            toValue: 1,
            duration: 2000,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(val, {
            toValue: 0,
            duration: 0,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]),
      );
    const a1 = makePulse(ring1, 0);
    const a2 = makePulse(ring2, 950);
    a1.start();
    a2.start();
    return () => {
      a1.stop();
      a2.stop();
    };
  }, [reduceMotion, ring1, ring2]);

  const progressPct = Math.round(((30 - countdown) / 30) * 100);

  const ringStyle = (val: Animated.Value) => ({
    position: 'absolute' as const,
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 2,
    borderColor: '#22C55E',
    opacity: val.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.65, 0.25, 0] }),
    transform: [{ scale: val.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.9] }) }],
  });

  return (
    <View
      style={{
        backgroundColor: '#06311D',
        borderRadius: RADII.xl,
        padding: 18,
        marginBottom: 14,
        overflow: 'hidden',
        alignItems: 'center',
      }}
    >
      {/* Top badge */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          backgroundColor: 'rgba(74, 222, 128, 0.16)',
          borderWidth: 1,
          borderColor: 'rgba(74, 222, 128, 0.35)',
          paddingHorizontal: 12,
          paddingVertical: 4,
          borderRadius: 999,
          marginBottom: 14,
        }}
      >
        <Sparkles size={12} color="#4ADE80" />
        <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#86EFAC' }}>
          {lang === 'en'
            ? `Hungarian Batch Matching · ${countdown}s`
            : `Đang ghép đợt Hungarian · Còn ${countdown}s`}
        </Text>
      </View>

      {/* Animated concentric radar */}
      <View
        style={{
          width: 112,
          height: 112,
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: 12,
        }}
      >
        {!reduceMotion && <Animated.View style={ringStyle(ring1)} />}
        {!reduceMotion && <Animated.View style={ringStyle(ring2)} />}
        <View
          style={{
            width: 58,
            height: 58,
            borderRadius: 29,
            backgroundColor: '#22C55E',
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#4ADE80',
            shadowOffset: { width: 0, height: 0 },
            shadowOpacity: 0.55,
            shadowRadius: 14,
            elevation: 6,
          }}
        >
          <Radar size={26} color="#FFFFFF" strokeWidth={2.2} />
        </View>
      </View>

      <Text
        style={{
          fontSize: 15.5,
          fontWeight: '800',
          color: '#FFFFFF',
          textAlign: 'center',
        }}
      >
        {applicantCount > 0
          ? lang === 'en'
            ? `${applicantCount} helper(s) registered for this batch`
            : `${applicantCount} thợ đủ hạng đã đăng ký nhận đơn`
          : lang === 'en'
            ? 'Searching eligible helpers nearby...'
            : 'Đang tìm thợ đủ hạng quanh khu vực của bạn...'}
      </Text>

      <Text
        style={{
          fontSize: 12.5,
          color: '#CFE7D8',
          textAlign: 'center',
          marginTop: 5,
          lineHeight: 18,
        }}
      >
        {tierLabel
          ? lang === 'en'
            ? `Selected tier: ${tierLabel} · Optimal match runs every 30 seconds`
            : `Hạng đã chọn: ${tierLabel} · Hệ thống ghép tối ưu mỗi 30 giây`
          : lang === 'en'
            ? 'System automatically selects the highest-scoring helper every 30s'
            : 'Hệ thống tự động chọn thợ phù hợp nhất theo điểm và khoảng cách'}
      </Text>

      {/* Progress bar */}
      <View
        style={{
          width: '100%',
          height: 5,
          borderRadius: 999,
          backgroundColor: 'rgba(255,255,255,0.14)',
          marginTop: 14,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            width: `${Math.max(8, progressPct)}%` as any,
            height: '100%',
            borderRadius: 999,
            backgroundColor: '#4ADE80',
          }}
        />
      </View>
      <Text
        style={{
          marginTop: 6,
          fontSize: 11,
          color: '#86EFAC',
          fontWeight: '600',
          ...TABULAR_NUMS,
        }}
      >
        {lang === 'en'
          ? `Next matching cycle in ${countdown}s`
          : `Chu kỳ ghép tiếp theo sau ${countdown}s`}
      </Text>
    </View>
  );
}

/** Spring-bouncing confirmation checkmark badge */
export function SuccessCheckBadge({ size = 56 }: { size?: number }) {
  const reduceMotion = useReduceMotion();
  const scale = useRef(new Animated.Value(reduceMotion ? 1 : 0.35)).current;

  useEffect(() => {
    if (reduceMotion) {
      scale.setValue(1);
      return;
    }
    const anim = Animated.spring(scale, {
      toValue: 1,
      friction: 5,
      tension: 110,
      useNativeDriver: USE_NATIVE_DRIVER,
    });
    anim.start();
    return () => anim.stop();
  }, [reduceMotion, scale]);

  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: '#DCFCE7',
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale }],
      }}
    >
      <View
        style={{
          width: Math.round(size * 0.72),
          height: Math.round(size * 0.72),
          borderRadius: Math.round((size * 0.72) / 2),
          backgroundColor: '#22C55E',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Check size={Math.round(size * 0.42)} color="#FFFFFF" strokeWidth={3} />
      </View>
    </Animated.View>
  );
}

/** Compact 4-stage progress timeline for job list cards */
const TIMELINE_STAGES_VI = ['Chờ ghép', 'Đã chốt', 'Đang làm', 'Hoàn tất'];
const TIMELINE_STAGES_EN = ['Matching', 'Confirmed', 'Working', 'Done'];

export function JobStatusTimeline({ status, lang = 'vi' }: { status: string; lang?: 'vi' | 'en' }) {
  if (
    status === 'cancelled' ||
    status === 'expired' ||
    status === 'refunded' ||
    status === 'disputed'
  ) {
    return null;
  }

  let activeStep = 0;
  if (
    status === 'confirmed' ||
    status === 'quote_selected' ||
    status === 'helper_on_the_way' ||
    status === 'helper_arrived'
  ) {
    activeStep = 1;
  } else if (status === 'in_progress' || status === 'pending_review') {
    activeStep = 2;
  } else if (status === 'completed') {
    activeStep = 3;
  }

  const labels = lang === 'en' ? TIMELINE_STAGES_EN : TIMELINE_STAGES_VI;

  return (
    <View style={{ marginTop: 4, marginBottom: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {labels.map((label, idx) => {
          const isDone = idx <= activeStep;
          const isCurrent = idx === activeStep;
          return (
            <React.Fragment key={label}>
              <View style={{ alignItems: 'center' }}>
                <View
                  style={{
                    width: isCurrent ? 10 : 8,
                    height: isCurrent ? 10 : 8,
                    borderRadius: 5,
                    backgroundColor: isDone ? '#22C55E' : '#E2E8F0',
                    borderWidth: isCurrent ? 2 : 0,
                    borderColor: '#BBF7D0',
                  }}
                />
              </View>
              {idx < labels.length - 1 && (
                <View
                  style={{
                    flex: 1,
                    height: 2,
                    backgroundColor: idx < activeStep ? '#22C55E' : '#E2E8F0',
                    marginHorizontal: 3,
                  }}
                />
              )}
            </React.Fragment>
          );
        })}
      </View>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          marginTop: 4,
        }}
      >
        {labels.map((label, idx) => (
          <Text
            key={label}
            style={{
              fontSize: 10,
              fontWeight: idx === activeStep ? '700' : '500',
              color: idx <= activeStep ? PALETTE.brandDeep : PALETTE.inkSubtle,
            }}
          >
            {label}
          </Text>
        ))}
      </View>
    </View>
  );
}
