import { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Image } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ONBOARDING_SEEN_KEY } from '@/app/onboarding';
import { ArrowRight, CheckCircle2, Home, Wrench } from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import { useAuthStore } from '@/stores/auth.store';
import { useTranslation } from '@/hooks/use-i18n';
import { useSwitchRole } from '@/hooks/use-api';
import { Button, Card, PALETTE, RADII, ICON_STROKE, useThemeColors } from '@/components/ui';

export default function SelectRoleScreen() {
  const router = useRouter();
  const { t, fs, lang } = useTranslation();
  const tc = useThemeColors();
  const { user, switchRole: updateStoreRole } = useAuthStore();
  const switchRoleMutation = useSwitchRole();
  const [selectedRole, setSelectedRole] = useState<'customer' | 'helper'>('customer');
  const [loading, setLoading] = useState(false);

  const handleConfirmRole = async () => {
    setLoading(true);
    try {
      await switchRoleMutation.mutateAsync(selectedRole);
      updateStoreRole(selectedRole);

      Toast.show({
        type: 'success',
        text1:
          selectedRole === 'customer'
            ? lang === 'en'
              ? 'Welcome to Green House!'
              : 'Chào mừng bạn đến với Green House!'
            : lang === 'en'
              ? 'Welcome Green House Partner!'
              : 'Chào mừng đối tác Green House!',
        text2:
          selectedRole === 'customer'
            ? lang === 'en'
              ? 'Start searching for handy services'
              : 'Bắt đầu tìm kiếm dịch vụ tiện ích'
            : lang === 'en'
              ? 'Start receiving jobs and earning income'
              : 'Bắt đầu nhận công việc và gia tăng thu nhập',
      });

      // B30: lần đầu đăng ký xong -> onboarding, đã xem rồi -> về trang chính
      const seen = await AsyncStorage.getItem(ONBOARDING_SEEN_KEY);
      if (!seen) {
        router.replace('/onboarding');
      } else if (selectedRole === 'helper') {
        router.replace('/(helper)/dashboard');
      } else {
        router.replace('/(customer)/home');
      }
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        (lang === 'en' ? 'An error occurred' : 'Đã có lỗi xảy ra');
      Toast.show({ type: 'error', text1: msg });
      // Fallback redirect (B30: vẫn qua onboarding nếu chưa xem)
      const seen = await AsyncStorage.getItem(ONBOARDING_SEEN_KEY);
      if (!seen) {
        router.replace('/onboarding');
      } else if (selectedRole === 'helper') {
        router.replace('/(helper)/dashboard');
      } else {
        router.replace('/(customer)/home');
      }
    } finally {
      setLoading(false);
    }
  };

  const insets = useSafeAreaInsets();
  void tc;

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: PALETTE.canvas,
        paddingTop: Math.max(insets.top, 16),
        paddingBottom: Math.max(insets.bottom, 16),
      }}
    >
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, padding: 20, justifyContent: 'space-between' }}
      >
        <View>
          {/* Header */}
          <View style={{ alignItems: 'center', marginTop: 12, marginBottom: 28 }}>
            <View
              style={{
                width: 68,
                height: 68,
                borderRadius: RADII.lg,
                backgroundColor: PALETTE.brandTint,
                borderWidth: 1,
                borderColor: PALETTE.brandBorder,
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 14,
              }}
            >
              <Image
                source={require('../../assets/images/logo.png')}
                style={{ width: 56, height: 56, borderRadius: RADII.md }}
                resizeMode="contain"
              />
            </View>
            <Text
              style={{
                fontSize: fs(23),
                fontWeight: '800',
                color: PALETTE.ink,
                textAlign: 'center',
                letterSpacing: -0.4,
              }}
            >
              {lang === 'en'
                ? `Welcome, ${user?.full_name?.split(' ').slice(-1)[0] ?? 'friend'}!`
                : `Chào mừng, ${user?.full_name?.split(' ').slice(-1)[0] ?? 'bạn'}!`}
            </Text>
            <Text
              style={{
                fontSize: fs(14.5),
                color: PALETTE.inkSecondary,
                textAlign: 'center',
                marginTop: 8,
                lineHeight: 22,
              }}
            >
              {lang === 'en'
                ? 'How would you like to use Green House?\n'
                : 'Bạn muốn sử dụng Green House như thế nào?\n'}
              <Text style={{ fontSize: fs(12.5), color: PALETTE.inkMuted }}>
                {lang === 'en'
                  ? '(You can switch anytime in settings)'
                  : '(Bạn có thể chuyển đổi linh hoạt bất kỳ lúc nào)'}
              </Text>
            </Text>
          </View>

          {/* Role Cards */}
          <View style={{ gap: 14 }}>
            {/* Customer Option */}
            <TouchableOpacity activeOpacity={0.85} onPress={() => setSelectedRole('customer')}>
              <Card
                variant={selectedRole === 'customer' ? 'accent' : 'default'}
                padding="lg"
                style={{
                  borderWidth: selectedRole === 'customer' ? 2 : 1,
                  borderColor: selectedRole === 'customer' ? PALETTE.brand : PALETTE.border,
                  gap: 12,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <View
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: RADII.md,
                      backgroundColor:
                        selectedRole === 'customer' ? PALETTE.surface : PALETTE.surfaceMuted,
                      borderWidth: 1,
                      borderColor:
                        selectedRole === 'customer' ? PALETTE.brandBorder : PALETTE.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Home
                      size={24}
                      color={selectedRole === 'customer' ? PALETTE.brand : PALETTE.inkMuted}
                      strokeWidth={ICON_STROKE}
                    />
                  </View>
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: RADII.pill,
                      borderWidth: 2,
                      borderColor:
                        selectedRole === 'customer' ? PALETTE.brand : PALETTE.borderStrong,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor:
                        selectedRole === 'customer' ? PALETTE.brand : 'transparent',
                    }}
                  >
                    {selectedRole === 'customer' && <CheckCircle2 size={16} color="#fff" />}
                  </View>
                </View>
                <View>
                  <Text style={{ fontSize: fs(17), fontWeight: '800', color: PALETTE.ink }}>
                    {lang === 'en' ? 'I need services' : 'Tôi cần thuê dịch vụ'}
                  </Text>
                  <Text
                    style={{
                      fontSize: fs(13.5),
                      color: PALETTE.inkSecondary,
                      marginTop: 4,
                      lineHeight: 20,
                    }}
                  >
                    {lang === 'en'
                      ? 'Find home cleaners, cooks, electricians and plumbers quickly and reliably.'
                      : 'Tìm người giúp việc, tổng vệ sinh, nấu ăn, sửa chữa điện nước gia đình nhanh chóng, tin cậy.'}
                  </Text>
                </View>
              </Card>
            </TouchableOpacity>

            {/* Helper / Worker Option */}
            <TouchableOpacity activeOpacity={0.85} onPress={() => setSelectedRole('helper')}>
              <Card
                variant={selectedRole === 'helper' ? 'accent' : 'default'}
                padding="lg"
                style={{
                  borderWidth: selectedRole === 'helper' ? 2 : 1,
                  borderColor: selectedRole === 'helper' ? PALETTE.brand : PALETTE.border,
                  gap: 12,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <View
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: RADII.md,
                      backgroundColor:
                        selectedRole === 'helper' ? PALETTE.surface : PALETTE.surfaceMuted,
                      borderWidth: 1,
                      borderColor:
                        selectedRole === 'helper' ? PALETTE.brandBorder : PALETTE.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Wrench
                      size={24}
                      color={selectedRole === 'helper' ? PALETTE.brand : PALETTE.inkMuted}
                      strokeWidth={ICON_STROKE}
                    />
                  </View>
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: RADII.pill,
                      borderWidth: 2,
                      borderColor:
                        selectedRole === 'helper' ? PALETTE.brand : PALETTE.borderStrong,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: selectedRole === 'helper' ? PALETTE.brand : 'transparent',
                    }}
                  >
                    {selectedRole === 'helper' && <CheckCircle2 size={16} color="#fff" />}
                  </View>
                </View>
                <View>
                  <Text style={{ fontSize: fs(17), fontWeight: '800', color: PALETTE.ink }}>
                    {lang === 'en' ? 'I want to work' : 'Tôi muốn nhận việc'}
                  </Text>
                  <Text
                    style={{
                      fontSize: fs(13.5),
                      color: PALETTE.inkSecondary,
                      marginTop: 4,
                      lineHeight: 20,
                    }}
                  >
                    {lang === 'en'
                      ? 'Become a helper partner to connect with thousands of customers around you.'
                      : 'Trở thành đối tác giúp việc, thợ sửa chữa để kết nối với hàng nghìn khách hàng xung quanh bạn.'}
                  </Text>
                </View>
              </Card>
            </TouchableOpacity>
          </View>
        </View>

        {/* Action Button */}
        <View style={{ marginTop: 24 }}>
          <Button
            title={lang === 'en' ? 'Get Started' : 'Bắt đầu trải nghiệm'}
            loading={loading}
            onPress={handleConfirmRole}
            icon={<ArrowRight size={18} color="#fff" strokeWidth={2} />}
          />
        </View>
      </ScrollView>
    </View>
  );
}
