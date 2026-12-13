import { View, Text, ScrollView, TouchableOpacity, RefreshControl, Clipboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ticket, Copy, Check, Clock } from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import { useMyVouchers } from '@/hooks/use-api';
import { formatDate } from '@/utils/date-format';
import { formatCurrency } from '@/services/i18n';
import { useTranslation } from '@/hooks/use-i18n';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import {
  Card,
  COLORS,
  PALETTE,
  RADII,
  TABULAR_NUMS,
  ICON_STROKE,
  TOUCH_MIN,
  EmptyState,
  ErrorState,
  LoadingSpinner,
  ScreenHeader,
  useThemeColors,
} from '@/components/ui';
import { useState } from 'react';

export default function CustomerVouchersScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, fs, lang, formatVoucherDesc } = useTranslation();
  const tc = useThemeColors();
  void insets;
  void tc;
  const { data: vouchers, isLoading, isError, refetch } = useMyVouchers();
  useRefreshOnFocus([refetch]);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const handleCopy = (code: string) => {
    Clipboard.setString(code);
    setCopiedCode(code);
    Toast.show({
      type: 'success',
      text1: t('voucher_copy_toast_title', { code }),
      text2: t('voucher_copy_toast_sub'),
    });
    setTimeout(() => {
      setCopiedCode(null);
    }, 2000);
  };

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <ScreenHeader title={t('voucher_title')} subtitle={t('home_vouchers_sub')} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 100 }}
        refreshControl={
          <RefreshControl refreshing={isLoading} onRefresh={refetch} colors={[PALETTE.brand]} />
        }
      >
        {isError ? (
          <ErrorState
            title={lang === 'en' ? 'Unable to load vouchers' : 'Không thể tải danh sách ưu đãi'}
            subtitle={
              lang === 'en'
                ? 'Could not connect to voucher service. Please check your network and retry.'
                : 'Không thể kết nối đến máy chủ ưu đãi. Vui lòng kiểm tra mạng và thử lại.'
            }
            onRetry={() => refetch()}
          />
        ) : isLoading ? (
          <LoadingSpinner />
        ) : !vouchers?.length ? (
          <EmptyState
            icon={<Ticket size={32} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />}
            title={t('voucher_empty_title')}
            subtitle={t('voucher_empty_sub')}
          />
        ) : (
          vouchers.map((v: any) => {
            const isPercent = v.discount_type === 'percent';
            const discountLabel = isPercent
              ? lang === 'en'
                ? `${v.discount_value}% OFF`
                : `Giảm ${v.discount_value}%`
              : lang === 'en'
                ? `${formatCurrency(v.discount_value, 'en')}₫ OFF`
                : `Giảm ${formatCurrency(v.discount_value, 'vi')}₫`;

            return (
              <Card
                key={v._id || v.code}
                style={{
                  padding: 16,
                  gap: 12,
                  borderLeftWidth: 4,
                  borderLeftColor: PALETTE.brand,
                  borderColor: PALETTE.border,
                  backgroundColor: PALETTE.surface,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                  }}
                >
                  <View style={{ flexDirection: 'row', gap: 12, flex: 1 }}>
                    <View
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: RADII.md,
                        backgroundColor: PALETTE.brandTint,
                        borderWidth: 1,
                        borderColor: PALETTE.brandBorder,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Ticket size={20} color={PALETTE.brand} strokeWidth={ICON_STROKE} />
                    </View>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text
                        style={{
                          fontSize: fs(17),
                          fontWeight: '800',
                          color: PALETTE.ink,
                          ...TABULAR_NUMS,
                        }}
                      >
                        {discountLabel}
                      </Text>
                      <Text
                        style={{
                          fontSize: fs(13),
                          color: PALETTE.inkSecondary,
                          lineHeight: 19,
                        }}
                      >
                        {formatVoucherDesc(v)}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Điều kiện & Hạn sử dụng */}
                <View
                  style={{
                    padding: 10,
                    backgroundColor: PALETTE.surfaceWarm,
                    borderWidth: 1,
                    borderColor: PALETTE.border,
                    borderRadius: RADII.sm,
                    gap: 5,
                  }}
                >
                  {v.min_order_amount > 0 && (
                    <Text style={{ fontSize: fs(12.5), color: PALETTE.inkSecondary }}>
                      • {lang === 'en' ? 'Min order: ' : 'Đơn tối thiểu: '}
                      <Text style={{ fontWeight: '700', color: PALETTE.ink, ...TABULAR_NUMS }}>
                        {formatCurrency(v.min_order_amount, lang)}₫
                      </Text>
                    </Text>
                  )}
                  {v.max_discount_amount && isPercent && (
                    <Text style={{ fontSize: fs(12.5), color: PALETTE.inkSecondary }}>
                      • {lang === 'en' ? 'Max discount: ' : 'Giảm tối đa: '}
                      <Text style={{ fontWeight: '700', color: PALETTE.ink, ...TABULAR_NUMS }}>
                        {formatCurrency(v.max_discount_amount, lang)}₫
                      </Text>
                    </Text>
                  )}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Clock size={13} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />
                    <Text style={{ fontSize: fs(12.5), color: PALETTE.inkMuted, ...TABULAR_NUMS }}>
                      {lang === 'en' ? 'Expires: ' : 'Hết hạn: '}
                      {v.valid_to || v.end_date || (v as any).expires_at
                        ? formatDate(v.valid_to || v.end_date || (v as any).expires_at, lang)
                        : lang === 'en'
                          ? 'No expiration'
                          : 'Không thời hạn'}
                    </Text>
                  </View>
                </View>

                {/* Mã Voucher + Nút sao chép */}
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingTop: 2,
                    gap: 10,
                  }}
                >
                  <View
                    style={{
                      borderWidth: 1,
                      borderStyle: 'dashed',
                      borderColor: PALETTE.brandBorder,
                      borderRadius: RADII.sm,
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      backgroundColor: PALETTE.brandTint,
                    }}
                  >
                    <Text
                      style={{
                        fontFamily: 'monospace',
                        fontWeight: '800',
                        fontSize: fs(13.5),
                        color: PALETTE.brandDeep,
                        letterSpacing: 1,
                      }}
                    >
                      {v.code}
                    </Text>
                  </View>

                  <TouchableOpacity
                    onPress={() => handleCopy(v.code)}
                    activeOpacity={0.8}
                    style={{
                      minHeight: TOUCH_MIN - 6,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      backgroundColor: copiedCode === v.code ? COLORS.success : PALETTE.brand,
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      borderRadius: RADII.sm,
                    }}
                  >
                    {copiedCode === v.code ? (
                      <>
                        <Check size={14} color="#fff" strokeWidth={2.2} />
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: fs(12.5) }}>
                          {t('voucher_copied')}
                        </Text>
                      </>
                    ) : (
                      <>
                        <Copy size={14} color="#fff" strokeWidth={2} />
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: fs(12.5) }}>
                          {t('voucher_copy')}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              </Card>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}
