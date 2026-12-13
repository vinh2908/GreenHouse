import { useState, useEffect } from 'react';
import {
  View,
  Text,
  Image,
  ScrollView,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Phone, Lock, Eye, EyeOff, X, KeyRound } from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import { useAuthStore } from '@/stores/auth.store';
import { useTranslation } from '@/hooks/use-i18n';
import { useLogin, useForgotPassword, useResetPassword } from '@/hooks/use-api';
import { mapAuthErrorMessage } from '@/services/i18n';
import { VIETNAMESE_PHONE_REGEX } from '@homemate/utils';
import {
  Button,
  Input,
  Card,
  NoticeBanner,
  COLORS,
  PALETTE,
  RADII,
  SHADOWS,
  TOUCH_MIN,
  ICON_STROKE,
} from '@/components/ui';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Stop, Rect } from 'react-native-svg';
import { FadeInView } from '@/components/common/motion';

export default function LoginScreen() {
  const router = useRouter();
  const { t, fs, lang } = useTranslation();
  const setAuth = useAuthStore(s => s.setAuth);
  const login = useLogin();
  const forgotPassword = useForgotPassword();
  const resetPassword = useResetPassword();

  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // ── Forgot Password Modal States ──────────────────────────────────────────
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotStep, setForgotStep] = useState<'phone' | 'reset'>('phone');
  const [resetPhone, setResetPhone] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  // P2-21: đếm ngược gửi lại mã ở bước reset (OTP hết hạn sau 5 phút)
  const [resetCountdown, setResetCountdown] = useState(0);

  // R12-4: chỉ tạo lại interval khi đếm ngược bắt đầu/dừng (resetCountdown
  // đổi từ 0 sang > 0 hoặc ngược lại). Dep cũ [resetCountdown] tạo lại
  // interval mỗi giây khi bộ đếm đang chạy.
  const isResetCountingDown = resetCountdown > 0;
  useEffect(() => {
    if (!isResetCountingDown) return;
    const timer = setInterval(() => setResetCountdown(c => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [isResetCountingDown]);

  const handleLogin = async () => {
    setLoginError(null);
    const identifier = phone.trim();
    // R12-5: mật khẩu validate VÀ gửi đều dùng bản đã trim — trước đây
    // validate password.trim() nhưng gửi password thô, lệch nhau.
    const cleanPassword = password.trim();
    if (!identifier || !cleanPassword) {
      const emptyMsg =
        lang === 'en'
          ? 'Please enter phone number or email and password'
          : 'Vui lòng nhập số điện thoại hoặc email và mật khẩu';
      setLoginError(emptyMsg);
      Toast.show({ type: 'error', text1: emptyMsg });
      return;
    }
    const cleanIdentifier = identifier.includes('@')
      ? identifier.toLowerCase()
      : identifier.replace(/\s+/g, '').replace(/^\+84/, '0');

    try {
      const { data } = await login.mutateAsync({ phone: cleanIdentifier, password: cleanPassword });
      const { access_token, refresh_token, user } = data.data;
      await setAuth(user, access_token, refresh_token);

      Toast.show({
        type: 'success',
        text1:
          lang === 'en'
            ? `Welcome ${user.full_name ?? ''}!`
            : `Xin chào ${user.full_name ?? 'bạn'}!`,
      });

      // R14-L4: Redirect by the resolved active role from auth store (preserves last-used role for dual-role users)
      const effectiveRole = useAuthStore.getState().user?.active_role || user.active_role;
      if (effectiveRole === 'helper') {
        router.replace('/(helper)/dashboard');
      } else {
        router.replace('/(customer)/home');
      }
    } catch (err: unknown) {
      // R12-3: lỗi mạng / server (Render cold-start, timeout, 5xx) không có
      // response lỗi xác thực — phải báo lỗi kết nối riêng, KHÔNG được báo
      // "sai mật khẩu" (lỗi đó chỉ dành cho 4xx có response từ server).
      // Guard isAxiosError để lỗi từ setAuth (SecureStore) không bị nhận
      // nhầm thành lỗi mạng.
      const axiosErr = err as {
        isAxiosError?: boolean;
        response?: { status?: number; data?: { message?: unknown } };
      };
      const status = axiosErr?.response?.status;
      const isServerUnreachable =
        axiosErr?.isAxiosError === true &&
        (!axiosErr.response || (typeof status === 'number' && status >= 500));
      if (isServerUnreachable) {
        const netMsg =
          lang === 'en'
            ? 'Cannot reach the server. Please check your connection and try again.'
            : 'Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại.';
        setLoginError(netMsg);
        Toast.show({
          type: 'error',
          text1: lang === 'en' ? 'Login failed' : 'Đăng nhập thất bại',
          text2: netMsg,
        });
        return;
      }
      const dataMsg = axiosErr?.response?.data?.message;
      const rawMsg = Array.isArray(dataMsg) ? dataMsg[0] : dataMsg;
      // P2-16: dịch message backend sang tiếng Anh khi ở chế độ English
      const msg =
        mapAuthErrorMessage(rawMsg, lang) ||
        (lang === 'en'
          ? 'Incorrect phone number or password'
          : 'Số điện thoại hoặc mật khẩu không chính xác');
      setLoginError(msg);
      Toast.show({
        type: 'error',
        text1: lang === 'en' ? 'Login failed' : 'Đăng nhập thất bại',
        text2: msg,
      });
    }
  };

  const handleSendResetOtp = async () => {
    const cleanPhone = resetPhone.trim().replace(/\s+/g, '').replace(/^\+84/, '0');
    if (!VIETNAMESE_PHONE_REGEX.test(cleanPhone)) {
      Toast.show({
        type: 'error',
        text1:
          lang === 'en'
            ? 'Please enter a valid 10-digit phone number'
            : 'Vui lòng nhập số điện thoại 10 số hợp lệ',
      });
      return;
    }
    try {
      await forgotPassword.mutateAsync(cleanPhone);
      setResetPhone(cleanPhone);
      setForgotStep('reset');
      setResetCountdown(60);
      Toast.show({
        type: 'success',
        text1: lang === 'en' ? 'Password reset OTP sent' : 'Đã gửi mã OTP đặt lại mật khẩu',
        text2:
          lang === 'en'
            ? 'Check your email inbox for the OTP code'
            : 'Kiểm tra hộp thư email của bạn để lấy mã OTP',
      });
    } catch (err: unknown) {
      const rawMsg = (err as { response?: { data?: { message?: unknown } } })?.response?.data
        ?.message;
      const msg =
        mapAuthErrorMessage(rawMsg, lang) ??
        (lang === 'en' ? 'Unable to send OTP at this time' : 'Không thể gửi OTP lúc này');
      Toast.show({ type: 'error', text1: msg });
    }
  };

  // P2-21: gửi lại mã ở bước reset — mirror otp.tsx (OTP hết hạn sau 5 phút,
  // trước đây chỉ có đường Back → nhập lại SĐT → gửi lại).
  const handleResendResetOtp = async () => {
    if (resetCountdown > 0 || forgotPassword.isPending) return;
    try {
      await forgotPassword.mutateAsync(resetPhone);
      setResetCountdown(60);
      Toast.show({
        type: 'success',
        text1: lang === 'en' ? 'OTP resent' : 'Đã gửi lại OTP',
        text2:
          lang === 'en'
            ? 'Check your email inbox for the new code'
            : 'Kiểm tra hộp thư email của bạn để lấy mã mới',
      });
    } catch (err: unknown) {
      const res = (err as { response?: { status?: number; data?: { message?: unknown } } })
        ?.response;
      const msg =
        mapAuthErrorMessage(res?.data?.message, lang) ??
        (lang === 'en' ? 'Unable to resend OTP at this time' : 'Không thể gửi lại OTP lúc này');
      if (res?.status === 429) setResetCountdown(3600);
      Toast.show({ type: 'error', text1: msg });
    }
  };

  const handleConfirmResetPassword = async () => {
    if (resetOtp.trim().length !== 6) {
      Toast.show({
        type: 'error',
        text1: lang === 'en' ? 'Please enter 6-digit OTP' : 'Vui lòng nhập mã OTP gồm 6 chữ số',
      });
      return;
    }
    // R12-5: mật khẩu mới validate VÀ gửi đều dùng bản đã trim (như login).
    const cleanNewPassword = newPassword.trim();
    if (cleanNewPassword.length < 8) {
      Toast.show({
        type: 'error',
        text1:
          lang === 'en'
            ? 'New password must have at least 8 characters'
            : 'Mật khẩu mới phải có ít nhất 8 ký tự',
      });
      return;
    }
    try {
      await resetPassword.mutateAsync({
        phone: resetPhone,
        otp: resetOtp.trim(),
        new_password: cleanNewPassword,
      });
      setShowForgotModal(false);
      setForgotStep('phone');
      setResetCountdown(0);
      setPhone(resetPhone);
      setPassword(cleanNewPassword);
      setResetOtp('');
      setNewPassword('');
      Toast.show({
        type: 'success',
        text1: lang === 'en' ? 'Password reset successful!' : 'Đặt lại mật khẩu thành công!',
        text2:
          lang === 'en'
            ? 'You can now log in with your new password'
            : 'Bạn có thể đăng nhập bằng mật khẩu mới',
      });
    } catch (err: unknown) {
      const rawMsg = (err as { response?: { data?: { message?: unknown } } })?.response?.data
        ?.message;
      const msg =
        mapAuthErrorMessage(rawMsg, lang) ??
        (lang === 'en' ? 'Invalid or expired OTP' : 'Mã OTP không đúng hoặc đã hết hạn');
      Toast.show({ type: 'error', text1: msg });
    }
  };

  const closeForgotModal = () => {
    setShowForgotModal(false);
    setForgotStep('phone');
    setResetCountdown(0);
  };

  const insets = useSafeAreaInsets();

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: PALETTE.canvas,
        paddingTop: Math.max(insets.top, 16),
        paddingBottom: Math.max(insets.bottom, 16),
      }}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: 20,
            paddingTop: 12,
            paddingBottom: 32,
          }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ width: '100%', maxWidth: 460, alignSelf: 'center' }}>
            {/* ── Curved Emerald Brand Hero + 3D Mascot ───────────────────── */}
            <FadeInView delay={0} distance={10} style={{ marginBottom: 18 }}>
              <View
                style={{
                  borderRadius: 28,
                  overflow: 'hidden',
                  paddingHorizontal: 20,
                  paddingTop: 22,
                  paddingBottom: 20,
                  alignItems: 'center',
                  position: 'relative',
                  ...SHADOWS.floating,
                }}
              >
                <Svg
                  height="100%"
                  width="100%"
                  style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                  pointerEvents="none"
                >
                  <Defs>
                    <SvgLinearGradient id="loginHeroGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <Stop offset="0%" stopColor="#064E3B" />
                      <Stop offset="55%" stopColor="#15803D" />
                      <Stop offset="100%" stopColor="#22C55E" />
                    </SvgLinearGradient>
                  </Defs>
                  <Rect width="100%" height="100%" rx={28} fill="url(#loginHeroGrad)" />
                </Svg>

                <View
                  style={{
                    width: 96,
                    height: 96,
                    borderRadius: 48,
                    backgroundColor: '#FFFFFF',
                    padding: 4,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: 12,
                    shadowColor: '#064E3B',
                    shadowOffset: { width: 0, height: 6 },
                    shadowOpacity: 0.25,
                    shadowRadius: 12,
                    elevation: 6,
                  }}
                >
                  <Image
                    source={require('../../assets/images/mascots/mascot-happy.jpg')}
                    style={{ width: 88, height: 88, borderRadius: 44 }}
                    resizeMode="cover"
                  />
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Text
                    style={{
                      fontSize: fs(26),
                      fontWeight: '900',
                      color: '#86EFAC',
                      letterSpacing: -0.6,
                    }}
                  >
                    GREEN
                  </Text>
                  <Text
                    style={{
                      fontSize: fs(26),
                      fontWeight: '900',
                      color: '#FFFFFF',
                      letterSpacing: -0.6,
                    }}
                  >
                    HOUSE
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: fs(13),
                    color: '#ECFDF5',
                    marginTop: 4,
                    fontWeight: '600',
                    textAlign: 'center',
                  }}
                >
                  {lang === 'en'
                    ? 'Home Services & Professional Helpers 24/7'
                    : 'Dịch vụ gia đình & Thợ chuyên nghiệp 24/7'}
                </Text>
              </View>
            </FadeInView>

            {/* ── Form Card ──────────────────────────────────────────────── */}
            <Card padding="lg" style={{ gap: 14 }}>
              <Input
                label={lang === 'en' ? 'Phone Number or Email' : 'Số điện thoại hoặc Email'}
                placeholder={
                  lang === 'en' ? 'Enter phone number or email' : 'Nhập SĐT hoặc email của bạn'
                }
                autoCapitalize="none"
                value={phone}
                onChangeText={setPhone}
                leftIcon={<Phone size={18} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />}
              />
              <Input
                label={lang === 'en' ? 'Password' : 'Mật khẩu'}
                placeholder={lang === 'en' ? 'Enter password' : 'Nhập mật khẩu'}
                secureTextEntry={!showPassword}
                value={password}
                onChangeText={setPassword}
                leftIcon={<Lock size={18} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />}
                rightIcon={
                  <TouchableOpacity
                    onPress={() => setShowPassword(!showPassword)}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    {showPassword ? (
                      <EyeOff size={18} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />
                    ) : (
                      <Eye size={18} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />
                    )}
                  </TouchableOpacity>
                }
              />

              <TouchableOpacity
                onPress={() => {
                  setResetPhone(phone.includes('@') ? '' : phone);
                  setForgotStep('phone');
                  setShowForgotModal(true);
                }}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={{
                  alignSelf: 'flex-end',
                  minHeight: 40,
                  paddingVertical: 6,
                  paddingHorizontal: 4,
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: PALETTE.brandDeep, fontSize: fs(14.5), fontWeight: '800' }}>
                  {lang === 'en' ? 'Forgot password?' : 'Quên mật khẩu?'}
                </Text>
              </TouchableOpacity>

              {loginError && <NoticeBanner tone="error" title={loginError} />}

              <Button
                title={lang === 'en' ? 'Log in' : 'Đăng nhập'}
                loading={login.isPending}
                onPress={handleLogin}
                style={{ marginTop: 4 }}
              />
            </Card>

            {/* ── Divider ────────────────────────────────────────────────── */}
            <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 18 }}>
              <View style={{ flex: 1, height: 1, backgroundColor: PALETTE.borderStrong }} />
              <Text
                style={{
                  marginHorizontal: 12,
                  color: PALETTE.inkSecondary,
                  fontSize: fs(13.5),
                  fontWeight: '700',
                }}
              >
                {lang === 'en' ? 'or' : 'hoặc'}
              </Text>
              <View style={{ flex: 1, height: 1, backgroundColor: PALETTE.borderStrong }} />
            </View>

            {/* ── Register Link & Guest Mode ──────────────────────────────────────── */}
            <View
              style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: 14 }}
            >
              <Text style={{ color: PALETTE.inkSecondary, fontSize: fs(14), fontWeight: '500' }}>
                {lang === 'en' ? "Don't have an account?" : 'Chưa có tài khoản?'}
              </Text>
              <TouchableOpacity
                onPress={() => router.push('/(auth)/register')}
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              >
                <Text style={{ color: PALETTE.brandDeep, fontWeight: '800', fontSize: fs(14) }}>
                  {lang === 'en' ? 'Register now' : 'Đăng ký ngay'}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={() => router.replace('/(customer)/home')}
              style={{
                alignSelf: 'center',
                minHeight: TOUCH_MIN,
                justifyContent: 'center',
                paddingVertical: 8,
                paddingHorizontal: 16,
                borderRadius: RADII.pill,
                borderWidth: 1,
                borderColor: PALETTE.borderStrong,
                backgroundColor: PALETTE.surface,
              }}
            >
              <Text style={{ color: PALETTE.inkSecondary, fontSize: fs(13.5), fontWeight: '700' }}>
                {lang === 'en' ? 'Skip, explore services now →' : 'Bỏ qua, khám phá dịch vụ ngay →'}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* ── Modal Quên Mật Khẩu & Đặt Lại Mật Khẩu ─────────────────────────── */}
      <Modal
        visible={showForgotModal}
        transparent
        animationType="slide"
        onRequestClose={closeForgotModal}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(20,36,27,0.48)',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              backgroundColor: PALETTE.surface,
              borderTopLeftRadius: RADII.xxl,
              borderTopRightRadius: RADII.xxl,
              padding: 24,
              paddingBottom: Math.max(insets.bottom + 16, 28),
              borderTopWidth: 1,
              borderTopColor: PALETTE.border,
              gap: 16,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: RADII.sm,
                    backgroundColor: PALETTE.brandTint,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <KeyRound size={18} color={PALETTE.brand} strokeWidth={ICON_STROKE} />
                </View>
                <Text style={{ fontSize: fs(18), fontWeight: '800', color: PALETTE.ink }}>
                  {forgotStep === 'phone'
                    ? lang === 'en'
                      ? 'Forgot Password'
                      : 'Quên mật khẩu'
                    : lang === 'en'
                      ? 'Reset New Password'
                      : 'Đặt lại mật khẩu mới'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={closeForgotModal}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: RADII.pill,
                  backgroundColor: PALETTE.surfaceMuted,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <X size={18} color={PALETTE.inkMuted} strokeWidth={2} />
              </TouchableOpacity>
            </View>

            {forgotStep === 'phone' ? (
              <>
                <Text style={{ fontSize: fs(13.5), color: PALETTE.inkSecondary, lineHeight: 20 }}>
                  {lang === 'en'
                    ? 'Enter your registered phone number — the verification OTP will be sent to the email registered with this phone number.'
                    : 'Nhập số điện thoại đã đăng ký tài khoản — mã OTP sẽ được gửi tới email đã đăng ký với số điện thoại này.'}
                </Text>
                <Input
                  label={lang === 'en' ? 'Registered Phone Number *' : 'Số điện thoại đăng ký *'}
                  placeholder={lang === 'en' ? 'E.g. 0365290805' : 'VD: 0365290805'}
                  keyboardType="phone-pad"
                  value={resetPhone}
                  onChangeText={setResetPhone}
                  leftIcon={<Phone size={18} color={PALETTE.inkSubtle} strokeWidth={ICON_STROKE} />}
                />
                <Button
                  title={lang === 'en' ? 'Send OTP code' : 'Gửi mã OTP'}
                  loading={forgotPassword.isPending}
                  onPress={handleSendResetOtp}
                />
              </>
            ) : (
              <>
                <Text style={{ fontSize: fs(13.5), color: PALETTE.inkSecondary, lineHeight: 20 }}>
                  {lang === 'en' ? (
                    <>
                      Enter the 6-digit OTP sent to the email registered with{' '}
                      <Text style={{ fontWeight: '800', color: PALETTE.ink }}>{resetPhone}</Text>{' '}
                      and your new password.
                    </>
                  ) : (
                    <>
                      Nhập mã OTP 6 chữ số đã gửi tới email đăng ký với số{' '}
                      <Text style={{ fontWeight: '800', color: PALETTE.ink }}>{resetPhone}</Text> và
                      mật khẩu mới.
                    </>
                  )}
                </Text>
                <Input
                  label={lang === 'en' ? 'OTP Code (6 digits) *' : 'Mã OTP (6 số) *'}
                  placeholder={lang === 'en' ? 'Enter 6-digit OTP' : 'Nhập 6 chữ số OTP'}
                  keyboardType="number-pad"
                  maxLength={6}
                  value={resetOtp}
                  onChangeText={setResetOtp}
                />
                <Input
                  label={
                    lang === 'en'
                      ? 'New Password (min 8 characters) *'
                      : 'Mật khẩu mới (tối thiểu 8 ký tự) *'
                  }
                  placeholder={lang === 'en' ? 'Enter new password' : 'Nhập mật khẩu mới'}
                  secureTextEntry
                  value={newPassword}
                  onChangeText={setNewPassword}
                  leftIcon={<Lock size={18} color={PALETTE.inkSubtle} strokeWidth={ICON_STROKE} />}
                />
                {/* P2-21: gửi lại mã khi OTP hết hạn (5 phút) */}
                <View style={{ alignItems: 'center' }}>
                  {resetCountdown > 0 ? (
                    <Text style={{ color: PALETTE.inkMuted, fontSize: fs(14) }}>
                      {lang === 'en' ? 'Resend in ' : 'Gửi lại sau '}
                      <Text style={{ color: PALETTE.brand, fontWeight: '700' }}>
                        {resetCountdown >= 120
                          ? `${Math.ceil(resetCountdown / 60)} min`
                          : `${resetCountdown}s`}
                      </Text>
                    </Text>
                  ) : (
                    <TouchableOpacity
                      onPress={handleResendResetOtp}
                      disabled={forgotPassword.isPending}
                      hitSlop={{ top: 8, bottom: 8, left: 10, right: 10 }}
                    >
                      <Text
                        style={{
                          color: PALETTE.brand,
                          fontWeight: '700',
                          fontSize: fs(14),
                          opacity: forgotPassword.isPending ? 0.6 : 1,
                        }}
                      >
                        {lang === 'en' ? 'Resend OTP' : 'Gửi lại OTP'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Button
                    title={lang === 'en' ? 'Back' : 'Quay lại'}
                    variant="outline"
                    fullWidth={false}
                    style={{ flex: 1 }}
                    onPress={() => {
                      setForgotStep('phone');
                      setResetCountdown(0);
                    }}
                  />
                  <Button
                    title={lang === 'en' ? 'Confirm Reset' : 'Xác nhận đổi'}
                    fullWidth={false}
                    style={{ flex: 1 }}
                    loading={resetPassword.isPending}
                    onPress={handleConfirmResetPassword}
                  />
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}
