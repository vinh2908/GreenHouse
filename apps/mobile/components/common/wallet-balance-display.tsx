import React from 'react';
import { View, Text, TouchableOpacity, StyleProp, TextStyle, ViewStyle } from 'react-native';
import { RefreshCw } from 'lucide-react-native';
import { useTranslation, fs } from '@/hooks/use-i18n';
import { TABULAR_NUMS } from '@/components/ui';
import { formatCurrency } from '@/services/i18n';

interface WalletBalanceDisplayProps {
  balance?: number | null;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
  textStyle?: StyleProp<TextStyle>;
  errorStyle?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  showRetryButton?: boolean;
  tone?: 'onDarkBg' | 'light';
}

export function WalletBalanceDisplay({
  balance,
  isLoading,
  isError,
  onRetry,
  textStyle,
  errorStyle,
  containerStyle,
  showRetryButton = true,
  tone = 'onDarkBg',
}: WalletBalanceDisplayProps) {
  const { lang } = useTranslation();

  if (isLoading && (balance === undefined || balance === null)) {
    return (
      <View style={containerStyle}>
        <Text
          style={[
            textStyle,
            {
              fontSize: fs(14),
              fontWeight: '600',
              opacity: 0.9,
            },
          ]}
        >
          {lang === 'en' ? 'Loading balance...' : 'Đang tải số dư...'}
        </Text>
      </View>
    );
  }

  const isLight = tone === 'light';

  if (isError && (balance === undefined || balance === null)) {
    return (
      <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8 }, containerStyle]}>
        <Text
          style={[
            {
              color: isLight ? '#DC2626' : '#F87171',
              fontSize: fs(14),
              fontWeight: '700',
            },
            errorStyle,
          ]}
        >
          {lang === 'en' ? 'Failed to load' : 'Không tải được'}
        </Text>
        {showRetryButton && onRetry && (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={onRetry}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 10,
              paddingVertical: 4,
              backgroundColor: isLight ? '#FEE2E2' : 'rgba(255, 255, 255, 0.2)',
              borderRadius: 8,
              borderWidth: 1,
              borderColor: isLight ? '#FCA5A5' : 'rgba(255, 255, 255, 0.35)',
            }}
          >
            <RefreshCw size={12} color={isLight ? '#DC2626' : '#FFFFFF'} />
            <Text
              style={{
                color: isLight ? '#B91C1C' : '#FFFFFF',
                fontSize: fs(11),
                fontWeight: '700',
              }}
            >
              {lang === 'en' ? 'Retry' : 'Thử lại'}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    );
  }

  const safeBalance = balance ?? 0;
  const formatted = formatCurrency(safeBalance, lang);

  return (
    <View style={containerStyle}>
      <Text style={[TABULAR_NUMS, textStyle]}>{formatted}₫</Text>
    </View>
  );
}
