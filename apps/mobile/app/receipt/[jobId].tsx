import React from 'react';
import { formatDateTime } from '@/utils/date-format';
import { formatCurrency } from '@/services/i18n';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2, Download, ShieldCheck } from 'lucide-react-native';
import dayjs from 'dayjs';
import Toast from 'react-native-toast-message';
import { useJobDetail, useJobContract } from '@/hooks/use-api';
import { useTranslation } from '@/hooks/use-i18n';
import { receiptPaymentMethodLabel, receiptSettlementBadge } from '@/utils/payment-method-label';
import { downloadInvoicePdf } from '@/services/invoice.service';
import {
  Button,
  LoadingSpinner,
  ScreenHeader,
  COLORS,
  PALETTE,
  RADII,
  SHADOWS,
  TABULAR_NUMS,
  ICON_STROKE,
  Separator,
  PriceText,
  useThemeColors,
} from '@/components/ui';

export default function ReceiptScreen() {
  const { jobId } = useLocalSearchParams<{ jobId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, fs, lang } = useTranslation();
  const tc = useThemeColors();
  const styles = React.useMemo(() => createStyles(tc), [tc]);

  const { data: job, isLoading: jobLoading } = useJobDetail(jobId);
  const { data: contract, isLoading: contractLoading } = useJobContract(jobId);

  if (jobLoading || contractLoading) {
    return <LoadingSpinner />;
  }

  if (!job) {
    return (
      <View style={[styles.container, { paddingTop: insets.top + 20, padding: 20 }]}>
        <Text style={{ fontSize: fs(16), color: tc.textSecondary, textAlign: 'center' }}>
          {lang === 'en' ? 'Job receipt not found.' : 'Không tìm thấy biên lai đơn hàng.'}
        </Text>
      </View>
    );
  }

  const helper = typeof job.helper_id === 'object' ? job.helper_id : null;
  const customer = typeof job.customer_id === 'object' ? job.customer_id : null;

  const materialsCost = contract?.materials_cost ?? job.materials_cost ?? 0;
  const sosSurcharge = job.sos_surcharge ?? 0;
  const baseLabor =
    contract?.labor_cost ??
    job.labor_cost ??
    Math.max(
      0,
      (contract?.total_price ?? job.total_price ?? job.fixed_price ?? 0) -
        materialsCost -
        sosSurcharge,
    );
  const discountAmount = job.discount_amount ?? 0;
  const loyaltyDiscount = job.loyalty_discount_amount ?? 0;
  const basePrice =
    contract?.total_price ??
    job.total_price ??
    job.fixed_price ??
    baseLabor + materialsCost + sosSurcharge;
  const netPaid = Math.max(0, basePrice - discountAmount - loyaltyDiscount);

  // R12-18 + R38: payment-method label for the job receipt.
  const paymentMethodLabel = receiptPaymentMethodLabel(job.payment_method, lang);

  // R13-B4: badge + số tiền theo chứng cứ quyết toán thật, không theo
  // payment_method đơn thuần — đơn bảo hành / chưa chọn phương thức / chưa
  // trả thì không được in "ESCROW SETTLED" và không được in giá hợp đồng
  // như tiền đã trả. Tiền mặt chỉ tính khi thợ đã xác nhận đã nhận.
  const settlement = receiptSettlementBadge(job);
  const settlementText =
    settlement === 'cash'
      ? lang === 'en'
        ? 'CASH PAID & VERIFIED'
        : 'ĐÃ THANH TOÁN TIỀN MẶT'
      : settlement === 'escrow'
        ? lang === 'en'
          ? 'ESCROW SETTLED & VERIFIED'
          : 'ĐÃ QUYẾT TOÁN ESCROW'
        : settlement === 'warranty'
          ? lang === 'en'
            ? 'WARRANTY — NO CHARGE'
            : 'BẢO HÀNH — MIỄN PHÍ'
          : lang === 'en'
            ? 'UNPAID — NO SETTLEMENT'
            : 'CHƯA THANH TOÁN';
  const settlementSettled = settlement === 'cash' || settlement === 'escrow';
  const amountPaid = !settlementSettled
    ? 0
    : (job.paid_amount ?? 0) > 0
      ? job.paid_amount
      : netPaid;

  const handleDownloadPdf = async () => {
    try {
      await downloadInvoicePdf(jobId);
      Toast.show({
        type: 'success',
        text1: lang === 'en' ? 'Receipt downloaded' : 'Đã tải biên lai thành công',
      });
    } catch {
      Toast.show({
        type: 'error',
        text1: lang === 'en' ? 'Failed to download receipt' : 'Không thể tải biên lai',
      });
    }
  };

  return (
    <View style={styles.container}>
      <ScreenHeader
        title={lang === 'en' ? 'Payment Receipt' : 'Biên lai thanh toán'}
        centerTitle
      />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Receipt Card */}
        <View style={styles.receiptCard}>
          {/* Top Brand Banner */}
          <View style={styles.brandBanner}>
            <View style={styles.successIcon}>
              <CheckCircle2 size={30} color={PALETTE.brand} strokeWidth={ICON_STROKE} />
            </View>
            <Text style={[styles.brandName, { fontSize: fs(20) }]}>GREENHOUSE</Text>
            <Text style={[styles.brandSubtitle, { fontSize: fs(12) }]}>
              {lang === 'en'
                ? 'Official Electronic Payment Receipt'
                : 'Biên lai thanh toán điện tử chính thức'}
            </Text>
            <View
              style={[
                styles.paidBadge,
                !settlementSettled && {
                  backgroundColor: PALETTE.warningBg,
                  borderColor: PALETTE.warningBorder,
                },
              ]}
            >
              <ShieldCheck
                size={14}
                color={settlementSettled ? PALETTE.brand : PALETTE.warning}
                strokeWidth={ICON_STROKE}
              />
              <Text
                style={[
                  styles.paidBadgeText,
                  { fontSize: fs(11.5) },
                  !settlementSettled && { color: PALETTE.warningText },
                ]}
              >
                {settlementText}
              </Text>
            </View>
          </View>

          {/* Amount Box */}
          <View style={styles.amountBox}>
            <Text style={[styles.amountLabel, { fontSize: fs(13) }]}>
              {lang === 'en' ? 'Total Amount Paid' : 'Tổng số tiền đã thanh toán'}
            </Text>
            <PriceText amount={amountPaid} size={28} color={PALETTE.brand} />
            <Text style={[styles.paymentMethodText, { fontSize: fs(12.5) }]}>
              {paymentMethodLabel}
            </Text>
          </View>

          <Separator my={16} />

          {/* Details list */}
          <View style={styles.detailsList}>
            <View style={styles.detailRow}>
              <Text style={[styles.detailKey, { fontSize: fs(13) }]}>
                {lang === 'en' ? 'Receipt ID' : 'Mã biên lai'}
              </Text>
              <Text style={[styles.detailValMono, { fontSize: fs(13) }]}>
                #{job.code || String(job._id).slice(-8).toUpperCase()}
              </Text>
            </View>

            <View style={styles.detailRow}>
              <Text style={[styles.detailKey, { fontSize: fs(13) }]}>
                {lang === 'en' ? 'Service / Job' : 'Dịch vụ'}
              </Text>
              <Text style={[styles.detailVal, { fontSize: fs(13) }]} numberOfLines={2}>
                {job.title}
              </Text>
            </View>

            <View style={styles.detailRow}>
              <Text style={[styles.detailKey, { fontSize: fs(13) }]}>
                {lang === 'en' ? 'Customer' : 'Khách hàng'}
              </Text>
              <Text style={[styles.detailVal, { fontSize: fs(13) }]}>
                {customer?.full_name || (lang === 'en' ? 'Customer' : 'Khách hàng')}
              </Text>
            </View>

            <View style={styles.detailRow}>
              <Text style={[styles.detailKey, { fontSize: fs(13) }]}>
                {lang === 'en' ? 'Service Partner' : 'Thợ thực hiện'}
              </Text>
              <Text style={[styles.detailVal, { fontSize: fs(13) }]}>
                {helper?.full_name || (lang === 'en' ? 'GreenHouse Partner' : 'Thợ đối tác')}
              </Text>
            </View>

            <View style={styles.detailRow}>
              <Text style={[styles.detailKey, { fontSize: fs(13) }]}>
                {lang === 'en' ? 'Settlement Time' : 'Thời gian quyết toán'}
              </Text>
              <Text style={[styles.detailVal, { fontSize: fs(13) }]}>
                {formatDateTime(dayjs(job.updated_at || job.created_at), lang)}
              </Text>
            </View>

            <Separator my={12} />

            {/* Breakdown */}
            <View style={styles.detailRow}>
              <Text style={[styles.detailKey, { fontSize: fs(13) }]}>
                {lang === 'en' ? 'Base Labor Cost' : 'Tiền công thợ'}
              </Text>
              <PriceText amount={baseLabor} size={13} color={tc.text} bold={false} />
            </View>

            {materialsCost > 0 && (
              <View style={styles.detailRow}>
                <Text style={[styles.detailKey, { fontSize: fs(13) }]}>
                  {lang === 'en' ? 'Materials Cost' : 'Chi phí vật tư'}
                </Text>
                <PriceText amount={materialsCost} size={13} color={tc.text} bold={false} />
              </View>
            )}

            {sosSurcharge > 0 && (
              <View style={styles.detailRow}>
                <Text style={[styles.detailKey, { fontSize: fs(13) }]}>
                  {lang === 'en' ? 'SOS Emergency Surcharge' : 'Phụ phí khẩn cấp SOS'}
                </Text>
                <PriceText amount={sosSurcharge} size={13} color={tc.text} bold={false} />
              </View>
            )}

            {discountAmount > 0 && (
              <View style={styles.detailRow}>
                <Text style={[styles.detailKey, { fontSize: fs(13), color: COLORS.success }]}>
                  {lang === 'en' ? 'Voucher Discount' : 'Giảm giá Voucher'}
                </Text>
                <Text style={{ fontSize: fs(13), color: COLORS.success, fontWeight: '700' }}>
                  -{formatCurrency(discountAmount, lang)}₫
                </Text>
              </View>
            )}

            {loyaltyDiscount > 0 && (
              <View style={styles.detailRow}>
                <Text style={[styles.detailKey, { fontSize: fs(13), color: COLORS.success }]}>
                  {lang === 'en' ? 'Loyalty Points Discount' : 'Giảm điểm thưởng'}
                </Text>
                <Text style={{ fontSize: fs(13), color: COLORS.success, fontWeight: '700' }}>
                  -{formatCurrency(loyaltyDiscount, lang)}₫
                </Text>
              </View>
            )}
          </View>

          {/* Footer stamp */}
          <View style={styles.stampFooter}>
            <Text style={[styles.stampText, { fontSize: fs(11) }]}>
              {lang === 'en'
                ? 'Thank you for choosing GreenHouse. This electronic receipt is stored on your permanent ledger.'
                : 'Cảm ơn quý khách đã tin dùng dịch vụ GreenHouse. Biên lai này được lưu vết bền vững trên hệ thống.'}
            </Text>
          </View>
        </View>

        {/* Action Buttons */}
        <View style={styles.actions}>
          <Button
            title={lang === 'en' ? 'Download PDF Receipt' : 'Tải biên lai PDF'}
            variant="outline"
            icon={<Download size={18} color={COLORS.primary} />}
            onPress={handleDownloadPdf}
          />
          <Button
            title={lang === 'en' ? 'Back to Job Details' : 'Quay lại chi tiết đơn'}
            onPress={() => router.back()}
          />
        </View>
      </ScrollView>
    </View>
  );
}

const createStyles = (tc: ReturnType<typeof useThemeColors>) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: PALETTE.canvas,
    },
    content: {
      padding: 16,
      paddingBottom: 40,
      gap: 16,
    },
    receiptCard: {
      backgroundColor: PALETTE.surface,
      borderRadius: RADII.lg,
      padding: 20,
      borderWidth: 1,
      borderColor: PALETTE.border,
      ...SHADOWS.card,
    },
    brandBanner: {
      alignItems: 'center',
      gap: 4,
      paddingBottom: 16,
    },
    successIcon: {
      width: 56,
      height: 56,
      borderRadius: RADII.xl,
      backgroundColor: PALETTE.brandTint,
      borderWidth: 1,
      borderColor: PALETTE.brandBorder,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 8,
    },
    brandName: {
      fontWeight: '900',
      color: PALETTE.brand,
      letterSpacing: 1,
    },
    brandSubtitle: {
      color: PALETTE.inkMuted,
      fontWeight: '500',
    },
    paidBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: PALETTE.successBg,
      borderWidth: 1,
      borderColor: PALETTE.successBorder,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: RADII.pill,
      marginTop: 6,
    },
    paidBadgeText: {
      fontWeight: '700',
      color: PALETTE.successText,
    },
    amountBox: {
      backgroundColor: PALETTE.surfaceWarm,
      borderRadius: RADII.md,
      padding: 16,
      alignItems: 'center',
      gap: 4,
      borderWidth: 1,
      borderColor: PALETTE.border,
    },
    amountLabel: {
      color: PALETTE.inkMuted,
      fontWeight: '600',
    },
    paymentMethodText: {
      color: PALETTE.inkSecondary,
      fontWeight: '600',
    },
    detailsList: {
      gap: 10,
    },
    detailRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 10,
    },
    detailKey: {
      color: PALETTE.inkMuted,
      fontWeight: '500',
    },
    detailVal: {
      fontWeight: '700',
      color: tc.text,
      maxWidth: '60%',
      textAlign: 'right',
      ...TABULAR_NUMS,
    },
    detailValMono: {
      fontWeight: '800',
      color: tc.text,
      fontFamily: 'monospace',
    },
    stampFooter: {
      marginTop: 20,
      paddingTop: 16,
      borderTopWidth: 1,
      borderTopColor: PALETTE.border,
      alignItems: 'center',
    },
    stampText: {
      color: PALETTE.inkMuted,
      textAlign: 'center',
      lineHeight: 17,
    },
    actions: {
      gap: 10,
    },
  });
