// apps/mobile/components/common/mascot-ai-assistant.tsx
// Linh vật Trợ lý Green House AI với hoạt ảnh đa lớp (lơ lửng, nghiêng đầu, thở, hào quang, biểu cảm theo trạng thái)
// và khung chat tư vấn nghiệp vụ GreenHouse theo vai trò Khách hàng / Thợ.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
  type ImageSourcePropType,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { ArrowRight, Headset, RotateCcw, Send, Sparkles, X } from 'lucide-react-native';
import type { AiChatMessage } from '@homemate/types';
import { ScalePressable } from '@/components/common/scale-pressable';
import { FadeInView, useReduceMotion } from '@/components/common/motion';
import { useAiSupport } from '@/hooks/use-api';
import { useTranslation } from '@/hooks/use-i18n';
import { lightImpact } from '@/services/haptics';
import { COLORS, PALETTE, SHADOWS, useThemeColors } from '@/components/ui';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

export type MascotMood = 'idle' | 'happy' | 'thinking' | 'greeting';

const MASCOT_IMAGES: Record<MascotMood, ImageSourcePropType> = {
  idle: require('@/assets/images/mascots/mascot-happy.jpg'),
  happy: require('@/assets/images/mascots/mascot-happy.jpg'),
  thinking: require('@/assets/images/mascots/mascot-thinking.jpg'),
  greeting: require('@/assets/images/mascots/mascot-hero.jpg'),
};

interface MascotActionShortcut {
  label: string;
  route: string;
}

interface MascotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  intent?: string;
  isMock?: boolean;
  actions?: MascotActionShortcut[];
}

/**
 * Animated 3D GreenHouse Mascot avatar with continuous levitation, gentle pendulum head tilt,
 * breathing scale, aura halo pulse, twinkling AI sparkle, and reactive bounce on mood transitions.
 */
export function AnimatedMascotAvatar({
  mood = 'happy',
  size = 54,
  showHalo = true,
  showSparkle = true,
}: {
  mood?: MascotMood;
  size?: number;
  showHalo?: boolean;
  showSparkle?: boolean;
}) {
  const reduceMotion = useReduceMotion();
  const bobAnim = useRef(new Animated.Value(0)).current;
  const tiltAnim = useRef(new Animated.Value(0)).current;
  const breatheAnim = useRef(new Animated.Value(1)).current;
  const moodPopAnim = useRef(new Animated.Value(1)).current;
  const haloAnim = useRef(new Animated.Value(0)).current;
  const sparkleAnim = useRef(new Animated.Value(0)).current;
  const prevMoodRef = useRef<MascotMood>(mood);

  // Continuous float + playful tilt loop (faster & livelier while thinking)
  useEffect(() => {
    if (reduceMotion) {
      bobAnim.setValue(0);
      tiltAnim.setValue(0);
      breatheAnim.setValue(1);
      return;
    }

    const isThinking = mood === 'thinking';
    const bobDuration = isThinking ? 380 : 1350;
    const tiltDuration = isThinking ? 640 : 2500;

    const bobLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(bobAnim, {
          toValue: 1,
          duration: bobDuration,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(bobAnim, {
          toValue: 0,
          duration: bobDuration,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    );

    const tiltLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(tiltAnim, {
          toValue: 1,
          duration: tiltDuration,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(tiltAnim, {
          toValue: -1,
          duration: tiltDuration * 2,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(tiltAnim, {
          toValue: 0,
          duration: tiltDuration,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    );

    const breatheLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(breatheAnim, {
          toValue: 1.055,
          duration: isThinking ? 480 : 1700,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(breatheAnim, {
          toValue: 0.98,
          duration: isThinking ? 480 : 1700,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    );

    bobLoop.start();
    tiltLoop.start();
    breatheLoop.start();

    return () => {
      bobLoop.stop();
      tiltLoop.stop();
      breatheLoop.stop();
    };
  }, [mood, reduceMotion, bobAnim, tiltAnim, breatheAnim]);

  // Ambient aura halo & floating sparkle loop
  useEffect(() => {
    if (reduceMotion) {
      haloAnim.setValue(0);
      sparkleAnim.setValue(0);
      return;
    }

    const haloLoop = showHalo
      ? Animated.loop(
          Animated.sequence([
            Animated.timing(haloAnim, {
              toValue: 1,
              duration: 2100,
              easing: Easing.out(Easing.quad),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(haloAnim, {
              toValue: 0,
              duration: 0,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
        )
      : null;

    const sparkleLoop = showSparkle
      ? Animated.loop(
          Animated.sequence([
            Animated.timing(sparkleAnim, {
              toValue: 1,
              duration: 1200,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(sparkleAnim, {
              toValue: 0,
              duration: 1200,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
        )
      : null;

    haloLoop?.start();
    sparkleLoop?.start();

    return () => {
      haloLoop?.stop();
      sparkleLoop?.stop();
    };
  }, [reduceMotion, showHalo, showSparkle, haloAnim, sparkleAnim]);

  // Tactile spring pop whenever mascot changes mood
  useEffect(() => {
    if (prevMoodRef.current === mood || reduceMotion) {
      prevMoodRef.current = mood;
      return;
    }
    prevMoodRef.current = mood;
    moodPopAnim.setValue(0.84);
    Animated.spring(moodPopAnim, {
      toValue: 1,
      friction: 4,
      tension: 150,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [mood, reduceMotion, moodPopAnim]);

  const translateY = bobAnim.interpolate({
    inputRange: [0, 1],
    outputRange: mood === 'thinking' ? [1, -6.5] : [3.5, -4],
  });

  const rotate = tiltAnim.interpolate({
    inputRange: [-1, 1],
    outputRange: mood === 'thinking' ? ['-8deg', '8deg'] : ['-4deg', '4deg'],
  });

  const haloScale = haloAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.96, 1.42],
  });

  const haloOpacity = haloAnim.interpolate({
    inputRange: [0, 0.35, 1],
    outputRange: [0.46, 0.22, 0],
  });

  const sparkleScale = sparkleAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.85, 1.2],
  });

  const combinedScale = Animated.multiply(breatheAnim, moodPopAnim);
  const badgeSize = Math.max(18, Math.round(size * 0.36));

  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
      }}
    >
      {showHalo && !reduceMotion && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: 2,
            borderColor: mood === 'thinking' ? '#F59E0B' : '#22C55E',
            backgroundColor:
              mood === 'thinking' ? 'rgba(245, 158, 11, 0.14)' : 'rgba(34, 197, 94, 0.16)',
            opacity: haloOpacity,
            transform: [{ scale: haloScale }],
          }}
        />
      )}

      <Animated.View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          padding: 2.5,
          backgroundColor: '#FFFFFF',
          borderWidth: 2,
          borderColor: mood === 'thinking' ? '#F59E0B' : PALETTE.brand,
          overflow: 'hidden',
          transform: [{ translateY }, { rotate }, { scale: combinedScale }],
          ...SHADOWS.card,
        }}
      >
        <Image
          source={MASCOT_IMAGES[mood]}
          style={{ width: '100%', height: '100%', borderRadius: size / 2 }}
          resizeMode="cover"
        />
      </Animated.View>

      {showSparkle && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -3,
            right: -3,
            width: badgeSize,
            height: badgeSize,
            borderRadius: badgeSize / 2,
            backgroundColor: mood === 'thinking' ? '#F59E0B' : '#16A34A',
            borderWidth: 1.5,
            borderColor: '#FFFFFF',
            alignItems: 'center',
            justifyContent: 'center',
            transform: [{ scale: sparkleScale }],
          }}
        >
          <Sparkles size={Math.max(10, Math.round(badgeSize * 0.56))} color="#FFFFFF" />
        </Animated.View>
      )}
    </View>
  );
}

/** Staggered 3-dot wave shown inside chat while Trợ lý Green House AI thinks */
export function MascotThinkingWave({ lang = 'vi' }: { lang?: 'vi' | 'en' }) {
  const reduceMotion = useReduceMotion();
  const d1 = useRef(new Animated.Value(0)).current;
  const d2 = useRef(new Animated.Value(0)).current;
  const d3 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) return;
    const bounce = (val: Animated.Value, delayMs: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delayMs),
          Animated.timing(val, {
            toValue: -5,
            duration: 240,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(val, {
            toValue: 0,
            duration: 240,
            easing: Easing.in(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.delay(Math.max(0, 320 - delayMs)),
        ]),
      );

    const a1 = bounce(d1, 0);
    const a2 = bounce(d2, 130);
    const a3 = bounce(d3, 260);
    a1.start();
    a2.start();
    a3.start();
    return () => {
      a1.stop();
      a2.stop();
      a3.stop();
    };
  }, [reduceMotion, d1, d2, d3]);

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, height: 18 }}>
        {[d1, d2, d3].map((anim, idx) => (
          <Animated.View
            key={idx}
            style={{
              width: 7,
              height: 7,
              borderRadius: 3.5,
              backgroundColor: PALETTE.brand,
              transform: [{ translateY: anim }],
            }}
          />
        ))}
      </View>
      <Text style={{ fontSize: 12.5, fontWeight: '600', color: PALETTE.inkSecondary }}>
        {lang === 'en'
          ? 'Green House AI Assistant is thinking...'
          : 'Trợ lý Green House AI đang suy nghĩ...'}
      </Text>
    </View>
  );
}

function buildShortcutsForIntent(
  intent: string | undefined,
  answerText: string,
  role: 'customer' | 'helper',
  lang: 'vi' | 'en',
): MascotActionShortcut[] {
  const lower = answerText.toLowerCase();
  const out: MascotActionShortcut[] = [];
  const pushUnique = (label: string, route: string) => {
    if (!out.some(item => item.route === route)) {
      out.push({ label, route });
    }
  };

  if (role === 'customer') {
    if (intent === 'sos' || lower.includes('sos')) {
      pushUnique(lang === 'en' ? 'Open SOS' : 'Mở SOS khẩn cấp', '/sos');
    }
    if (
      intent === 'booking' ||
      intent === 'ai_photo' ||
      lower.includes('đặt đơn') ||
      lower.includes('hạng') ||
      lower.includes('chụp ảnh')
    ) {
      pushUnique(lang === 'en' ? 'Book a service' : 'Mở Đặt đơn ngay', '/(customer)/booking');
    }
    if (intent === 'payment' || intent === 'refund' || lower.includes('ví')) {
      pushUnique(lang === 'en' ? 'Open Wallet' : 'Xem Ví & Tài khoản', '/(customer)/profile');
    }
  } else {
    if (intent === 'kyc' || lower.includes('kyc') || lower.includes('cccd')) {
      pushUnique(lang === 'en' ? 'Check e-KYC' : 'Mở hồ sơ e-KYC', '/kyc');
    }
    if (intent === 'payment' || lower.includes('rút tiền') || lower.includes('ví')) {
      pushUnique(lang === 'en' ? 'Wallet & Earnings' : 'Xem Thu nhập & Ví', '/(helper)/earnings');
    }
    if (
      intent === 'helper_score' ||
      intent === 'booking' ||
      lower.includes('nhận việc') ||
      lower.includes('điểm')
    ) {
      pushUnique(lang === 'en' ? 'Browse jobs' : 'Xem Việc đang mở', '/(helper)/jobs');
    }
  }

  if (
    intent === 'complaint' ||
    intent === 'error' ||
    intent === 'cancel_booking' ||
    lower.includes('hỗ trợ') ||
    lower.includes('0365290805')
  ) {
    pushUnique(lang === 'en' ? 'Live Support Chat' : 'Chat nhân viên hỗ trợ', '/support-chat');
  }

  return out.slice(0, 2);
}

/** Interactive Chat Modal with animated Trợ lý Green House AI */
export function MascotAiModal({
  visible,
  onClose,
  role = 'customer',
}: {
  visible: boolean;
  onClose: () => void;
  role?: 'customer' | 'helper';
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { fs, lang } = useTranslation();
  const tc = useThemeColors();
  const aiSupport = useAiSupport();
  const scrollRef = useRef<ScrollView>(null);
  const modalPop = useRef(new Animated.Value(0.92)).current;
  const reduceMotion = useReduceMotion();

  const quickPrompts = useMemo(() => {
    if (role === 'helper') {
      return lang === 'en'
        ? [
            'How is helper score (/100) calculated?',
            'How do fees & wallet withdrawals work?',
            'How does e-KYC approval work?',
            'How does 30s batch matching work?',
          ]
        : [
            'Cách tính điểm thợ thang 100?',
            'Phí sàn & rút tiền về ngân hàng?',
            'Quy trình duyệt e-KYC mất bao lâu?',
            'Ghép đợt 30s hoạt động thế nào?',
          ];
    }
    return lang === 'en'
      ? [
          'How do Standard / Plus / Premium tiers differ?',
          'How does 30s Hungarian matching work?',
          'How do payments & wallet protection work?',
          'How to scan an issue photo with AI?',
        ]
      : [
          '3 hạng thợ khác nhau thế nào?',
          'Ghép đợt 30 giây là sao?',
          'Cách thanh toán & bảo vệ tiền?',
          'Chụp ảnh AI đặt việc ở đâu?',
        ];
  }, [role, lang]);

  const initialGreeting = useMemo<MascotMessage>(
    () => ({
      id: 'mascot-welcome',
      role: 'assistant',
      content:
        role === 'helper'
          ? lang === 'en'
            ? "Hi! I'm Green House AI Assistant 🌿 Ask me about helper scores (/100), e-KYC verification, 30s batch matching, fees, or bank withdrawals!"
            : 'Chào bạn! Mình là Trợ lý Green House AI 🌿 Bạn cần hỏi về cách tính điểm thang 100, duyệt e-KYC, ghép đợt 30s hay rút tiền về ngân hàng cứ nhắn mình nhé!'
          : lang === 'en'
            ? "Hi! I'm Green House AI Assistant 🌿 Ask me about service tiers (Standard/Plus/Premium), 30s matching, AI photo scan, payments, or SOS rescue!"
            : 'Chào bạn! Mình là Trợ lý Green House AI 🌿 Bạn cần tư vấn về 3 hạng thợ, ghép đợt 30s, chụp ảnh sự cố AI hay thanh toán ví cứ hỏi mình ngay nhé!',
      actions:
        role === 'helper'
          ? [{ label: lang === 'en' ? 'Open Jobs' : 'Xem Việc mới', route: '/(helper)/jobs' }]
          : [
              {
                label: lang === 'en' ? 'Book Service' : 'Mở Đặt đơn',
                route: '/(customer)/booking',
              },
            ],
    }),
    [role, lang],
  );

  const [messages, setMessages] = useState<MascotMessage[]>([initialGreeting]);
  const [input, setInput] = useState('');
  const [mood, setMood] = useState<MascotMood>('greeting');

  useEffect(() => {
    setMessages(prev => (prev.length <= 1 ? [initialGreeting] : prev));
  }, [initialGreeting]);

  useEffect(() => {
    if (!visible) return;
    setMood('greeting');
    if (!reduceMotion) {
      modalPop.setValue(0.92);
      Animated.spring(modalPop, {
        toValue: 1,
        friction: 7,
        tension: 120,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    } else {
      modalPop.setValue(1);
    }
    const timer = setTimeout(() => {
      setMood(curr => (curr === 'greeting' ? 'happy' : curr));
    }, 1800);
    return () => clearTimeout(timer);
  }, [visible, reduceMotion, modalPop]);

  const handleReset = () => {
    void lightImpact();
    setMessages([initialGreeting]);
    setInput('');
    setMood('greeting');
  };

  const handleSend = async (overrideText?: string) => {
    const q = (overrideText ?? input).trim();
    if (!q || aiSupport.isPending) return;

    void lightImpact();
    if (!overrideText) setInput('');

    const userMsg: MascotMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: q,
    };

    const historyPayload: AiChatMessage[] = messages
      .filter(m => m.id !== 'mascot-welcome')
      .slice(-8)
      .map(m => ({ role: m.role, content: m.content }));

    setMessages(prev => [...prev, userMsg]);
    setMood('thinking');
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);

    try {
      const { data } = await aiSupport.mutateAsync({
        message: q,
        history: historyPayload,
      });
      const res = data?.data ?? data;
      const answerText: string =
        res?.answer ||
        (lang === 'en'
          ? 'Sorry, I am having trouble answering right now. Please try Support Chat.'
          : 'Xin lỗi, mình đang gặp sự cố kết nối. Bạn thử hỏi lại hoặc mở Chat nhân viên hỗ trợ nhé!');
      const actions = buildShortcutsForIntent(res?.intent, answerText, role, lang);

      setMessages(prev => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: answerText,
          intent: res?.intent,
          isMock: !!res?.is_mock,
          actions,
        },
      ]);
      setMood('happy');
    } catch {
      setMessages(prev => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content:
            lang === 'en'
              ? 'Network issue while contacting AI. You can chat directly with our support team anytime!'
              : 'Mạng đang chậm nên Trợ lý Green House AI chưa trả lời được. Bạn có thể bấm bên dưới để chat trực tiếp với đội hỗ trợ nhé!',
          intent: 'error',
          actions: [
            {
              label: lang === 'en' ? 'Live Support Chat' : 'Chat nhân viên hỗ trợ',
              route: '/support-chat',
            },
          ],
        },
      ]);
      setMood('happy');
    } finally {
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{
          flex: 1,
          backgroundColor: 'rgba(15, 23, 42, 0.56)',
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 14,
          paddingTop: Math.max(insets.top + 12, 24),
          paddingBottom: Math.max(insets.bottom + 12, 20),
        }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable
          style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }}
          onPress={onClose}
        />

        <Animated.View
          style={{
            width: '100%',
            maxWidth: 500,
            height: '86%',
            maxHeight: 680,
            backgroundColor: tc.surface,
            borderRadius: 26,
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: '#BBF7D0',
            transform: [{ scale: modalPop }],
            ...SHADOWS.floating,
          }}
        >
          {/* Header with Live Animated Mascot */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: 16,
              paddingVertical: 14,
              backgroundColor: '#ECFDF5',
              borderBottomWidth: 1,
              borderBottomColor: '#D1FAE5',
            }}
          >
            <AnimatedMascotAvatar mood={mood} size={52} showHalo showSparkle />

            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text
                  style={{ fontSize: fs(16), fontWeight: '900', color: '#064E3B' }}
                  numberOfLines={1}
                >
                  {lang === 'en' ? 'Green House AI Assistant' : 'Trợ lý Green House AI'}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
                <View
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 4,
                    backgroundColor: mood === 'thinking' ? '#F59E0B' : '#22C55E',
                  }}
                />
                <Text
                  style={{ fontSize: fs(12), fontWeight: '600', color: '#047857' }}
                  numberOfLines={1}
                >
                  {mood === 'thinking'
                    ? lang === 'en'
                      ? 'Thinking of the best answer...'
                      : 'Đang suy nghĩ câu trả lời...'
                    : lang === 'en'
                      ? 'Ready to help 24/7'
                      : 'Sẵn sàng tư vấn 24/7'}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              onPress={handleReset}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel={lang === 'en' ? 'New conversation' : 'Làm mới cuộc trò chuyện'}
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: '#D1FAE5',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <RotateCcw size={15} color="#047857" />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={onClose}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel={lang === 'en' ? 'Close' : 'Đóng'}
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                backgroundColor: '#FFFFFF',
                borderWidth: 1,
                borderColor: '#D1FAE5',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={17} color="#334155" />
            </TouchableOpacity>
          </View>

          {/* Conversation Scroll */}
          <ScrollView
            ref={scrollRef}
            style={{ flex: 1, backgroundColor: PALETTE.canvas }}
            contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 20 }}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
          >
            {messages.map((m, idx) => {
              const isUser = m.role === 'user';
              return (
                <FadeInView
                  key={m.id}
                  delay={idx === 0 ? 0 : 40}
                  distance={8}
                  style={{
                    flexDirection: 'row',
                    justifyContent: isUser ? 'flex-end' : 'flex-start',
                    alignItems: 'flex-end',
                    gap: 8,
                  }}
                >
                  {!isUser && (
                    <AnimatedMascotAvatar
                      mood="idle"
                      size={30}
                      showHalo={false}
                      showSparkle={false}
                    />
                  )}
                  <View
                    style={{
                      maxWidth: '82%',
                      gap: 7,
                    }}
                  >
                    <View
                      style={{
                        backgroundColor: isUser ? '#22C55E' : tc.surface,
                        borderRadius: 18,
                        borderBottomRightRadius: isUser ? 4 : 18,
                        borderBottomLeftRadius: isUser ? 18 : 4,
                        paddingHorizontal: 14,
                        paddingVertical: 11,
                        borderWidth: isUser ? 0 : 1,
                        borderColor: '#E2E8F0',
                        ...SHADOWS.card,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: fs(13.5),
                          lineHeight: 20,
                          color: isUser ? '#FFFFFF' : PALETTE.ink,
                          fontWeight: isUser ? '600' : '500',
                        }}
                      >
                        {m.content}
                      </Text>
                    </View>

                    {!isUser && m.actions && m.actions.length > 0 && (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {m.actions.map(act => (
                          <ScalePressable
                            key={`${m.id}-${act.route}`}
                            onPress={() => {
                              onClose();
                              router.push(act.route as any);
                            }}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 4,
                              backgroundColor: '#ECFDF5',
                              borderWidth: 1,
                              borderColor: '#86EFAC',
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                              borderRadius: 999,
                            }}
                          >
                            <Text
                              style={{ fontSize: fs(11.5), fontWeight: '700', color: '#15803D' }}
                            >
                              {act.label}
                            </Text>
                            <ArrowRight size={12} color="#15803D" />
                          </ScalePressable>
                        ))}
                      </View>
                    )}
                  </View>
                </FadeInView>
              );
            })}

            {aiSupport.isPending && (
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
                <AnimatedMascotAvatar mood="thinking" size={30} showHalo showSparkle={false} />
                <View
                  style={{
                    backgroundColor: tc.surface,
                    borderRadius: 18,
                    borderBottomLeftRadius: 4,
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderWidth: 1,
                    borderColor: '#FDE68A',
                  }}
                >
                  <MascotThinkingWave lang={lang} />
                </View>
              </View>
            )}
          </ScrollView>

          {/* Suggested Quick Prompts */}
          <View
            style={{
              backgroundColor: tc.surface,
              borderTopWidth: 1,
              borderTopColor: PALETTE.border,
              paddingTop: 8,
            }}
          >
            <ScrollView
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 12, gap: 7, paddingBottom: 8 }}
            >
              {quickPrompts.map(q => (
                <TouchableOpacity
                  key={q}
                  activeOpacity={0.75}
                  disabled={aiSupport.isPending}
                  onPress={() => handleSend(q)}
                  style={{
                    backgroundColor: '#F0FDF4',
                    borderWidth: 1,
                    borderColor: '#BBF7D0',
                    borderRadius: 999,
                    paddingHorizontal: 11,
                    paddingVertical: 6,
                  }}
                >
                  <Text style={{ fontSize: fs(11.5), fontWeight: '700', color: '#15803D' }}>
                    {q}
                  </Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => {
                  onClose();
                  router.push('/support-chat');
                }}
                style={{
                  backgroundColor: '#F8FAFC',
                  borderWidth: 1,
                  borderColor: '#CBD5E1',
                  borderRadius: 999,
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Headset size={12} color="#334155" />
                <Text style={{ fontSize: fs(11.5), fontWeight: '700', color: '#334155' }}>
                  {lang === 'en' ? 'Human Support' : 'Nhân viên hỗ trợ'}
                </Text>
              </TouchableOpacity>
            </ScrollView>

            {/* Input Row */}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 12,
                paddingBottom: 12,
                paddingTop: 2,
              }}
            >
              <TextInput
                style={{
                  flex: 1,
                  backgroundColor: PALETTE.canvas,
                  borderWidth: 1.2,
                  borderColor: '#CBD5E1',
                  borderRadius: 18,
                  paddingHorizontal: 14,
                  paddingVertical: Platform.OS === 'ios' ? 10 : 8,
                  fontSize: fs(13.5),
                  color: PALETTE.ink,
                }}
                placeholder={
                  lang === 'en'
                    ? 'Ask Green House AI Assistant anything...'
                    : 'Nhập câu hỏi cho Trợ lý Green House AI...'
                }
                placeholderTextColor={PALETTE.inkSubtle}
                value={input}
                onChangeText={setInput}
                onSubmitEditing={() => handleSend()}
                returnKeyType="send"
              />
              <ScalePressable
                disabled={!input.trim() || aiSupport.isPending}
                onPress={() => handleSend()}
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 21,
                  backgroundColor: input.trim() && !aiSupport.isPending ? '#22C55E' : '#CBD5E1',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Send size={17} color="#FFFFFF" />
              </ScalePressable>
            </View>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Floating animated Mascot Companion + greeting tooltip + Modal controller.
 * Mounts cleanly on Customer Home & Helper Dashboard above the bottom tab bar.
 */
export function MascotAiCompanion({
  role = 'customer',
  extraBottomOffset = 0,
}: {
  role?: 'customer' | 'helper';
  extraBottomOffset?: number;
}) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { lang } = useTranslation();
  const reduceMotion = useReduceMotion();
  const [open, setOpen] = useState(false);
  const [showTip, setShowTip] = useState(true);
  const tipAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!showTip) return;
    if (!reduceMotion) {
      Animated.timing(tipAnim, {
        toValue: 1,
        duration: 380,
        easing: Easing.out(Easing.back(1.2)),
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    } else {
      tipAnim.setValue(1);
    }

    const timer = setTimeout(() => {
      setShowTip(false);
    }, 5500);
    return () => clearTimeout(timer);
  }, [showTip, reduceMotion, tipAnim]);

  const rightOffset =
    windowWidth > 780 ? Math.max(16, Math.floor((windowWidth - 680) / 2) - 64) : 14;
  const bottomOffset =
    (Platform.OS === 'web' ? 84 : Math.max(88, insets.bottom + 72)) + extraBottomOffset;

  return (
    <>
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          bottom: bottomOffset,
          right: rightOffset,
          zIndex: 995,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {showTip && !open && (
          <Animated.View
            style={{
              backgroundColor: '#064E3B',
              borderRadius: 14,
              paddingHorizontal: 11,
              paddingVertical: 7,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              maxWidth: 180,
              opacity: tipAnim,
              transform: [
                {
                  translateX: tipAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [12, 0],
                  }),
                },
              ],
              ...SHADOWS.card,
            }}
          >
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => {
                setShowTip(false);
                setOpen(true);
              }}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '700' }}>
                {lang === 'en' ? 'Need help? Ask AI!' : 'Hỏi Trợ lý Green House AI!'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setShowTip(false)}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <X size={12} color="#86EFAC" />
            </TouchableOpacity>
          </Animated.View>
        )}

        <ScalePressable
          activeScale={0.92}
          onPress={() => {
            void lightImpact();
            setShowTip(false);
            setOpen(true);
          }}
          accessibilityLabel={
            lang === 'en' ? 'Open Green House AI Assistant' : 'Mở Trợ lý Green House AI'
          }
          style={{ alignItems: 'center' }}
        >
          <AnimatedMascotAvatar mood={open ? 'greeting' : 'happy'} size={54} showHalo showSparkle />
          <View
            style={{
              marginTop: -7,
              backgroundColor: COLORS.primaryDark,
              borderWidth: 1.5,
              borderColor: '#FFFFFF',
              borderRadius: 999,
              paddingHorizontal: 7,
              paddingVertical: 1.5,
              ...SHADOWS.card,
            }}
          >
            <Text
              style={{ fontSize: 9.5, fontWeight: '900', color: '#FFFFFF', letterSpacing: 0.3 }}
            >
              AI
            </Text>
          </View>
        </ScalePressable>
      </View>

      <MascotAiModal visible={open} onClose={() => setOpen(false)} role={role} />
    </>
  );
}
