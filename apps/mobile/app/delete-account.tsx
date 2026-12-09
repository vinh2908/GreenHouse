// app/delete-account.tsx — B24: Xoá tài khoản (lớp xác nhận 2: mật khẩu).
// Lớp 1 là Alert xác nhận ở màn Tài khoản; màn này là lớp 2: nhập mật khẩu.
// Backend xoá mềm (DELETE /auth/me): is_deleted=true, vô hiệu mọi token,
// dữ liệu đơn cũ vẫn còn cho admin tra cứu.
import { useState } from 'react';
import { View, Text, TouchableOpacity, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { AlertTriangle, Eye, EyeOff, Trash2 } from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from '@/hooks/use-i18n';
import { useDeleteAccount } from '@/hooks/use-api';
import { useAuthStore } from '@/stores/auth.store';
import {
  Button,
  Card,
  NoticeBanner,
  ScreenHeader,
  PALETTE,
  RADII,
  ICON_STROKE,
  useThemeColors,
} from '@/components/ui';

export default function DeleteAccountScreen() {
  const router = useRouter();
  const { t, fs, lang } = useTranslation();
  const tc = useThemeColors();
  const insets = useSafeAreaInsets();
  void tc;
  void insets;
  const queryClient = useQueryClient();
  const logout = useAuthStore(s => s.logout);
  const deleteAccount = useDeleteAccount();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');

  const handleBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(customer)/profile');
  };

  const handleDelete = () => {
    if (!password.trim()) {
      setError(t('delete_account_password_label'));
      return;
    }
    setError('');
    deleteAccount.mutate(
      { password: password.trim() },
      {
        onSuccess: async () => {
          Toast.show({ type: 'success', text1: t('delete_account_success') });
          queryClient.clear();
          await logout();
          router.replace('/(auth)/login');
        },
        onError: (err: any) => {
          const status = err?.response?.status;
          setError(
            status === 401
              ? t('delete_account_wrong_password')
              : err?.response?.data?.message ||
                  (lang === 'en'
                    ? 'Failed to delete account. Please try again.'
                    : 'Xoá tài khoản thất bại. Vui lòng thử lại.'),
          );
        },
      },
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <ScreenHeader title={t('delete_account_title')} onBack={handleBack} />

      <View style={{ padding: 16, gap: 16 }}>
        <NoticeBanner
          tone="error"
          icon={<AlertTriangle size={20} color={PALETTE.error} strokeWidth={ICON_STROKE} />}
          title={t('delete_account_warn')}
        />

        <Card padding="lg" style={{ gap: 14 }}>
          <View style={{ gap: 8 }}>
            <Text style={{ fontSize: fs(13.5), fontWeight: '700', color: PALETTE.inkSecondary }}>
              {t('delete_account_password_label')}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                minHeight: 48,
                borderWidth: 1.5,
                borderColor: error ? PALETTE.error : PALETTE.borderStrong,
                borderRadius: RADII.sm,
                backgroundColor: PALETTE.surface,
                paddingHorizontal: 14,
              }}
            >
              <TextInput
                value={password}
                onChangeText={v => {
                  setPassword(v);
                  setError('');
                }}
                placeholder={t('delete_account_password_placeholder')}
                placeholderTextColor={PALETTE.inkSubtle}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                style={{ flex: 1, paddingVertical: 12, fontSize: fs(15), color: PALETTE.ink }}
              />
              <TouchableOpacity
                onPress={() => setShowPassword(v => !v)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                {showPassword ? (
                  <EyeOff size={18} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />
                ) : (
                  <Eye size={18} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />
                )}
              </TouchableOpacity>
            </View>
            {error ? (
              <Text style={{ fontSize: fs(12.5), fontWeight: '600', color: PALETTE.error }}>
                {error}
              </Text>
            ) : null}
          </View>

          <Button
            title={t('delete_account')}
            variant="danger"
            icon={<Trash2 size={17} color="#fff" strokeWidth={2} />}
            loading={deleteAccount.isPending}
            disabled={!password.trim()}
            onPress={handleDelete}
          />
        </Card>
      </View>
    </View>
  );
}
