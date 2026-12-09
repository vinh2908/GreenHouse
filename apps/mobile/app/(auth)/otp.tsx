import { useState, useRef, useEffect } from 'react';
import { View, Text, TouchableOpacity, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Mail } from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import { useAuthStore } from '@/stores/auth.store';
import { useTranslation } from '@/hooks/use-i18n';
import { useVerifyOtp, useResendOtp } from '@/hooks/use-api';
import { mapAuthErrorMessage } from '@/services/i18n';
import apiClient from '@/services/api-client';
import {
  Button,
  Card,
  ScreenHeader,
  PALETTE,
  RADII,
  TABULAR_NUMS,
  ICON_STROKE,
  useThemeColors,
} from '@/components/ui';

export default function OtpScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { phone, email } = useLocalSearchParams<{ phone?: string; email?: string }>();
  const { t, fs, lang } = useTranslation();
  const tc = useThemeColors();
  const setAuth = useAuthStore(s => s.setAuth);
  const setUser = useAuthStore(s => s.setUser);

  const verifyOtp = useVerifyOtp();
  const resendOtp = useResendOtp();

  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [countdown, setCountdown] = useState(60);
  // P2-19: cờ xác minh chung cho cả 2 nhánh (email gọi apiClient trực tiếp nên
  // verifyOtp.isPending không phủ được) — chặn double-submit / auto-submit + tap.
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const inputs = useRef<(TextInput | null)[]>([]);

  // R12-4 (same pattern as login.tsx): only recreate the interval when the
  // countdown starts/stops, not every second while it runs.
  const isCountingDown = countdown > 0;
  useEffect(() => {
    if (!isCountingDown) return;
    const t = setInterval(() => setCountdown(c => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [isCountingDown]);

  const handleChange = (text: string, index: number) => {
    const newOtp = [...otp];
    newOtp[index] = text;
    setOtp(newOtp);
    if (text && index < 5) inputs.current[index + 1]?.focus();
    if (!text && index > 0) inputs.current[index - 1]?.focus();
    // Auto-submit when filled
    if (newOtp.every(d => d) && newOtp.join('').length === 6) {
      handleVerify(newOtp.join(''));
    }
  };

  const handleVerify = async (code?: string) => {
    const otpCode = code ?? otp.join('');
    if (otpCode.length !== 6) {
      Toast.show({
        type: 'error',
        text1: lang === 'en' ? 'Enter 6-digit OTP code' : 'Nhập đủ 6 ký tự OTP',
      });
      return;
    }
    // P2-19: chặn lần xác minh thứ 2 trong khi lần đầu đang bay (auto-submit
    // khi đủ 6 số + bấm nút Xác nhận sẽ bắn trùng, lần 2 fail "OTP không đúng"
    // dù lần 1 đã thành công).
    if (verifying) return;
    setVerifying(true);
    try {
      if (email) {
        await apiClient.post('/auth/verify-email', { email: email.trim(), otp: otpCode });
        // P0-7: đồng bộ cờ xác minh vào store + cache profile để banner biến
        // mất ngay, không chờ refetch.
        const currentUser = useAuthStore.getState().user;
        if (currentUser) setUser({ ...currentUser, is_verified: true });
        queryClient.invalidateQueries({ queryKey: ['profile', 'me'] });
        Toast.show({
          type: 'success',
          text1: lang === 'en' ? 'Email verified successfully!' : 'Xác minh email thành công!',
        });
        router.replace('/(auth)/select-role');
      } else {
        const res = await verifyOtp.mutateAsync({ phone: phone!, otp: otpCode });
        const data = res.data?.data;
        if (data?.access_token && data?.user) {
          await setAuth(data.user, data.access_token, data.refresh_token);
          // Sau khi đăng ký & OTP xong, đưa sang màn hình chọn Role
          router.replace('/(auth)/select-role');
        } else {
          Toast.show({
            type: 'success',
            text1: lang === 'en' ? 'Verified successfully' : 'Xác minh thành công',
            text2: lang === 'en' ? 'Please log in' : 'Vui lòng đăng nhập',
          });
          router.replace('/(auth)/login');
        }
      }
    } catch (err: unknown) {
      const rawMsg = (err as { response?: { data?: { message?: unknown } } })?.response?.data
        ?.message;
      const msg =
        mapAuthErrorMessage(rawMsg, lang) ??
        (lang === 'en' ? 'Invalid or expired OTP code' : 'Mã OTP không đúng hoặc đã hết hạn');
      Toast.show({ type: 'error', text1: msg });
      setOtp(['', '', '', '', '', '']);
      inputs.current[0]?.focus();
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (countdown > 0 || resending) return;
    setResending(true);
    try {
      if (email) {
        await apiClient.post('/auth/verify-email/resend', { email: email.trim() });
      } else {
        await resendOtp.mutateAsync(phone!);
      }
      setCountdown(60);
      Toast.show({ type: 'success', text1: lang === 'en' ? 'OTP resent' : 'Đã gửi lại OTP' });
    } catch (err: unknown) {
      // P2-17: hiện lý do thật thay vì "Failed to resend OTP" chung chung —
      // 429 (quá 5 lần/giờ) khóa nút tới hết khung 1 giờ, lỗi gửi mail thì
      // giữ countdown = 0 để bấm thử lại ngay.
      const res = (err as { response?: { status?: number; data?: { message?: unknown } } })
        ?.response;
      const msg =
        mapAuthErrorMessage(res?.data?.message, lang) ??
        (lang === 'en' ? 'Failed to resend OTP' : 'Gửi lại OTP thất bại');
      if (res?.status === 429) setCountdown(3600);
      Toast.show({ type: 'error', text1: msg });
    } finally {
      setResending(false);
    }
  };

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(auth)/register');
    }
  };

  const insets = useSafeAreaInsets();
  void insets;
  void tc;

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <ScreenHeader
        title={lang === 'en' ? 'Verify OTP' : 'Xác minh OTP'}
        onBack={handleBack}
      />

      <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 24 }}>
        <Card padding="lg" style={{ gap: 24 }}>
          <View style={{ alignItems: 'center' }}>
            <View
              style={{
                width: 68,
                height: 68,
                borderRadius: RADII.xl,
                backgroundColor: PALETTE.brandTint,
                borderWidth: 1,
                borderColor: PALETTE.brandBorder,
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 16,
              }}
            >
              <Mail size={30} color={PALETTE.brand} strokeWidth={ICON_STROKE} />
            </View>
            <Text
              style={{
                fontSize: fs(18),
                fontWeight: '800',
                color: PALETTE.ink,
                textAlign: 'center',
              }}
            >
              {lang === 'en' ? 'Enter Verification Code' : 'Nhập mã xác minh'}
            </Text>
            <Text
              style={{
                fontSize: fs(13.5),
                color: PALETTE.inkMuted,
                textAlign: 'center',
                marginTop: 8,
                lineHeight: 20,
              }}
            >
              {lang === 'en'
                ? `A 6-digit OTP was sent to your email\n`
                : `Mã OTP 6 số đã được gửi đến email\n`}
              <Text style={{ fontWeight: '700', color: PALETTE.ink }}>{email || phone}</Text>
            </Text>
            <Text
              style={{
                fontSize: fs(12.5),
                color: PALETTE.inkMuted,
                textAlign: 'center',
                marginTop: 6,
                lineHeight: 18,
              }}
            >
              {lang === 'en'
                ? "Can't find the code? Please check your Spam / Junk folder."
                : 'Không thấy mã? Vui lòng kiểm tra thư mục Spam / Thư rác.'}
            </Text>
          </View>

          {/* OTP inputs */}
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
            {otp.map((digit, i) => (
              <TextInput
                key={i}
                ref={el => {
                  inputs.current[i] = el;
                }}
                value={digit}
                onChangeText={text => handleChange(text.slice(-1), i)}
                maxLength={1}
                keyboardType="number-pad"
                style={{
                  width: 46,
                  height: 54,
                  borderRadius: RADII.sm,
                  textAlign: 'center',
                  fontSize: fs(21),
                  fontWeight: '800',
                  color: PALETTE.ink,
                  borderWidth: 1.5,
                  borderColor: digit ? PALETTE.brand : PALETTE.borderStrong,
                  backgroundColor: digit ? PALETTE.brandTint : PALETTE.surfaceWarm,
                  ...TABULAR_NUMS,
                }}
              />
            ))}
          </View>

          <Button
            title={lang === 'en' ? 'Confirm' : 'Xác nhận'}
            loading={verifyOtp.isPending || verifying}
            disabled={verifying}
            onPress={() => handleVerify()}
          />

          {/* Resend */}
          <View style={{ alignItems: 'center' }}>
            {countdown > 0 ? (
              <Text style={{ color: PALETTE.inkMuted, fontSize: fs(13.5) }}>
                {lang === 'en' ? 'Resend in ' : 'Gửi lại sau '}
                <Text style={{ color: PALETTE.brand, fontWeight: '700', ...TABULAR_NUMS }}>
                  {countdown >= 120 ? `${Math.ceil(countdown / 60)} min` : `${countdown}s`}
                </Text>
              </Text>
            ) : (
              <TouchableOpacity
                onPress={handleResend}
                disabled={resending}
                hitSlop={{ top: 8, bottom: 8, left: 10, right: 10 }}
              >
                <Text
                  style={{
                    color: PALETTE.brand,
                    fontWeight: '700',
                    fontSize: fs(14),
                    opacity: resending ? 0.6 : 1,
                  }}
                >
                  {lang === 'en' ? 'Resend OTP' : 'Gửi lại OTP'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </Card>
      </View>
    </View>
  );
}
