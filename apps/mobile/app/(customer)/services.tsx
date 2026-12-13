import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  useWindowDimensions,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import {
  Search,
  Sparkles,
  Zap,
  Home,
  UtensilsCrossed,
  Package,
  PawPrint,
  Wrench,
  Shirt,
  Wind,
  HeartHandshake,
  Truck,
  Lightbulb,
  X,
} from 'lucide-react-native';
import { ScalePressable } from '@/components/common/scale-pressable';
import { ServiceIcon, getServiceTileColors } from '@/components/common/service-icon';
import { FadeInView } from '@/components/common/motion';
import { useTranslation } from '@/hooks/use-i18n';
import { useServices } from '@/hooks/use-api';
import { formatCurrency, I18nKey } from '@/services/i18n';
import { removeVietnameseDiacritics } from '@/utils/search';
import { buildServicePrefill } from '@/utils/service-prefill';
import {
  Badge,
  EmptyState,
  FilterChip,
  PALETTE,
  RADII,
  SHADOWS,
  ScreenHeader,
  TABULAR_NUMS,
  ICON_STROKE,
  TOUCH_MIN,
  useThemeColors,
} from '@/components/ui';

export interface ServiceItem {
  id: string;
  name: string;
  nameKey: I18nKey;
  priceType: 'fixed_from' | 'custom_deal' | 'quote_job' | 'quote_trip';
  unitKey?: I18nKey;
  icon: React.ComponentType<{ size?: number; color?: string }>;
  slug: string;
  isCustom?: boolean;
  badgeKey?: I18nKey;
  subtitle?: string;
  subtitleKey?: I18nKey;
  pastelBg: string;
  pastelColor: string;
}

export const SERVICES_CATALOG: ServiceItem[] = [
  {
    id: '1',
    name: 'Giúp việc theo giờ',
    nameKey: 'svc_housekeeping_hourly',
    priceType: 'fixed_from',
    unitKey: 'price_per_hour',
    icon: Sparkles,
    slug: 'housekeeping_hourly',
    pastelBg: '#ECFDF5',
    pastelColor: '#047857',
  },
  {
    id: '2',
    name: 'Tổng vệ sinh nhà cửa',
    nameKey: 'svc_deep_cleaning',
    priceType: 'fixed_from',
    unitKey: 'price_per_shift',
    icon: Home,
    slug: 'deep_cleaning',
    pastelBg: '#F0FDFA',
    pastelColor: '#0F766E',
  },
  {
    id: '3',
    name: 'Nấu ăn gia đình',
    nameKey: 'svc_cooking',
    priceType: 'fixed_from',
    unitKey: 'price_per_meal',
    icon: UtensilsCrossed,
    slug: 'cooking',
    pastelBg: '#FFF7ED',
    pastelColor: '#C2410C',
  },
  {
    id: '4',
    name: 'Giặt ủi quần áo',
    nameKey: 'svc_laundry',
    priceType: 'fixed_from',
    unitKey: 'price_per_kg',
    icon: Shirt,
    slug: 'laundry',
    pastelBg: '#F0FDF4',
    pastelColor: '#15803D',
  },
  {
    id: '5',
    name: 'Chăm sóc người già & Trẻ nhỏ',
    nameKey: 'svc_caregiving',
    priceType: 'fixed_from',
    unitKey: 'price_per_hour',
    icon: HeartHandshake,
    slug: 'caregiving',
    pastelBg: '#FDF2F8',
    pastelColor: '#BE185D',
  },
  {
    id: '6',
    name: 'Chăm sóc thú cưng',
    nameKey: 'svc_pet_care',
    priceType: 'fixed_from',
    unitKey: 'price_per_hour',
    icon: PawPrint,
    slug: 'pet_care',
    pastelBg: '#FFF1F2',
    pastelColor: '#BE123C',
  },
  {
    id: '7',
    name: 'Sửa điện gia dụng',
    nameKey: 'svc_electrician',
    priceType: 'quote_job',
    icon: Zap,
    slug: 'electrician',
    pastelBg: '#FFFBEB',
    pastelColor: '#B45309',
  },
  {
    id: '8',
    name: 'Sửa ống nước',
    nameKey: 'svc_plumbing',
    priceType: 'fixed_from',
    unitKey: 'price_per_hour',
    icon: Wrench,
    slug: 'plumber',
    pastelBg: '#EFF6FF',
    pastelColor: '#1D4ED8',
  },
  {
    id: '9',
    name: 'Vệ sinh máy lạnh',
    nameKey: 'svc_ac_repair',
    priceType: 'fixed_from',
    unitKey: 'price_per_unit',
    icon: Wind,
    slug: 'ac_repair',
    pastelBg: '#F0F9FF',
    pastelColor: '#0369A1',
  },
  {
    id: '10',
    name: 'Chuyển nhà',
    nameKey: 'svc_moving_help',
    priceType: 'fixed_from',
    unitKey: 'price_per_hour',
    icon: Package,
    slug: 'moving_help',
    pastelBg: '#F5F3FF',
    pastelColor: '#6D28D9',
  },
  {
    id: '11',
    name: 'Bốc hàng, vận chuyển',
    nameKey: 'svc_handyman',
    priceType: 'fixed_from',
    unitKey: 'price_per_hour',
    icon: Truck,
    slug: 'handyman',
    pastelBg: '#FAF5FF',
    pastelColor: '#7E22CE',
  },
  {
    id: '12',
    name: 'Dịch vụ khác — tự ghi việc, tự set giá',
    nameKey: 'svc_custom',
    priceType: 'custom_deal',
    icon: Lightbulb,
    slug: 'custom',
    isCustom: true,
    badgeKey: 'badge_new',
    subtitleKey: 'svc_custom_sub',
    subtitle: 'Việc gì cũng đăng được',
    pastelBg: '#ECFDF5',
    pastelColor: '#059669',
  },
];

type CategoryKey = 'all' | 'cleaning' | 'repair' | 'care' | 'transport';

interface CategoryFilter {
  key: CategoryKey;
  labelKey: I18nKey;
  slugs: string[];
}

const CATEGORIES: CategoryFilter[] = [
  {
    key: 'all',
    labelKey: 'cat_all',
    slugs: SERVICES_CATALOG.map(s => s.slug),
  },
  {
    key: 'cleaning',
    labelKey: 'cat_cleaning',
    slugs: ['housekeeping_hourly', 'deep_cleaning', 'cooking', 'laundry', 'custom'],
  },
  {
    key: 'repair',
    labelKey: 'cat_repair',
    slugs: ['electrician', 'plumber', 'ac_repair', 'custom'],
  },
  {
    key: 'care',
    labelKey: 'cat_care',
    slugs: ['caregiving', 'pet_care', 'custom'],
  },
  {
    key: 'transport',
    labelKey: 'cat_transport',
    slugs: ['moving_help', 'handyman', 'custom'],
  },
];

export default function AllServicesScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { t, lang } = useTranslation();
  const tc = useThemeColors();
  const { q } = useLocalSearchParams<{ q?: string }>();

  const [selectedCategory, setSelectedCategory] = useState<CategoryKey>('all');
  const [searchQuery, setSearchQuery] = useState(q || '');

  useEffect(() => {
    if (typeof q === 'string') {
      setSearchQuery(q);
      setSelectedCategory('all');
    }
  }, [q]);

  const { data: services } = useServices();

  const filteredServices = useMemo(() => {
    const activeCat = CATEGORIES.find(c => c.key === selectedCategory) || CATEGORIES[0];
    let list = SERVICES_CATALOG.filter(s => activeCat.slugs.includes(s.slug));

    const cleanQuery = removeVietnameseDiacritics(searchQuery.trim());
    if (cleanQuery) {
      list = SERVICES_CATALOG.filter(s => {
        const normName = removeVietnameseDiacritics(s.name);
        const normTranslated = removeVietnameseDiacritics(t(s.nameKey));
        const normSlug = removeVietnameseDiacritics(s.slug.replace(/_/g, ' '));
        const normSub = removeVietnameseDiacritics(s.subtitle || '');
        return (
          normName.includes(cleanQuery) ||
          normTranslated.includes(cleanQuery) ||
          normSlug.includes(cleanQuery) ||
          normSub.includes(cleanQuery)
        );
      });
    }

    return list;
  }, [selectedCategory, searchQuery, t]);

  // Responsive 2-column calculation
  const containerPadding = 16;
  const cardGap = 12;
  const contentWidth = Math.min(windowWidth, 680) - containerPadding * 2;
  const cardWidth = Math.floor((contentWidth - cardGap) / 2);

  const handleSelectService = (svc: ServiceItem) => {
    const isCustom = svc.isCustom;
    const matched = services?.find(s => s.slug === svc.slug);
    const displayName = t(svc.nameKey) || svc.name;

    if (isCustom) {
      const prefill = buildServicePrefill({ slug: 'custom', name: displayName, lang });
      router.push({
        pathname: '/(customer)/booking',
        params: {
          custom_service_name: displayName,
          prefill_title: prefill.title,
          prefill_description: prefill.description,
        },
      });
    } else if (matched) {
      const prefill = buildServicePrefill({
        slug: matched.slug,
        name: matched.name || displayName,
        apiDescription: matched.description,
        lang,
      });
      router.push({
        pathname: '/(customer)/booking',
        params: {
          service_id: matched._id,
          service_slug: matched.slug,
          prefill_title: prefill.title,
          prefill_description: prefill.description,
        },
      });
    } else {
      const prefill = buildServicePrefill({
        slug: svc.slug,
        customServiceName: displayName,
        lang,
      });
      router.push({
        pathname: '/(customer)/booking',
        params: {
          custom_service_name: displayName,
          prefill_title: prefill.title,
          prefill_description: prefill.description,
        },
      });
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <ScreenHeader
        title={lang === 'en' ? 'All Services' : 'Tất cả dịch vụ'}
        right={<Badge tone="brand" label={String(filteredServices.length)} pill />}
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: containerPadding,
          paddingTop: 16,
          paddingBottom: Math.max(insets.bottom + 40, 60),
          maxWidth: 680,
          width: '100%',
          alignSelf: 'center',
        }}
      >
        {/* ── Search Input ── */}
        <View
          style={{
            backgroundColor: PALETTE.surface,
            borderRadius: RADII.md,
            borderWidth: 1,
            borderColor: PALETTE.borderStrong,
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 14,
            minHeight: TOUCH_MIN + 2,
            marginBottom: 14,
          }}
        >
          <Search size={18} color={PALETTE.inkSubtle} strokeWidth={ICON_STROKE} />
          <TextInput
            style={{
              flex: 1,
              marginLeft: 10,
              fontSize: 14,
              color: PALETTE.ink,
              paddingVertical: Platform.OS === 'ios' ? 10 : 8,
            }}
            placeholder={
              lang === 'en'
                ? 'Search cleaning, electrician, cooking...'
                : 'Tìm dịch vụ dọn nhà, sửa điện, nấu ăn...'
            }
            placeholderTextColor={PALETTE.inkSubtle}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setSearchQuery('')}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <X size={16} color={PALETTE.inkMuted} strokeWidth={2} />
            </TouchableOpacity>
          )}
        </View>

        {/* ── Category Filter Pills ── */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 16 }}
        >
          {CATEGORIES.map(cat => {
            const isSelected = selectedCategory === cat.key && !searchQuery.trim();
            return (
              <FilterChip
                key={cat.key}
                label={t(cat.labelKey)}
                active={isSelected}
                onPress={() => {
                  setSelectedCategory(cat.key);
                  if (searchQuery.trim()) setSearchQuery('');
                }}
              />
            );
          })}
        </ScrollView>

        {/* ── Services Grid (2 Columns) ── */}
        {filteredServices.length === 0 ? (
          <View
            style={{
              backgroundColor: PALETTE.surface,
              borderRadius: RADII.lg,
              borderWidth: 1,
              borderColor: PALETTE.border,
              marginTop: 8,
            }}
          >
            <EmptyState
              icon={<Search size={28} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />}
              title={
                lang === 'en' ? 'No matching services found' : 'Không tìm thấy dịch vụ phù hợp'
              }
              subtitle={
                lang === 'en'
                  ? 'Try another search term or choose "Custom Service" to post any request.'
                  : 'Thử tìm từ khóa khác hoặc chọn "Dịch vụ khác" để tự đăng việc theo ý bạn.'
              }
              action={lang === 'en' ? 'Select Custom Service' : 'Chọn Dịch vụ khác'}
              onAction={() => {
                const customSvc = SERVICES_CATALOG.find(s => s.isCustom);
                if (customSvc) handleSelectService(customSvc);
              }}
            />
          </View>
        ) : (
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: cardGap,
              justifyContent: 'space-between',
            }}
          >
            {filteredServices.map((svc, idx) => {
              const isCustom = svc.isCustom;
              const matched = services?.find(s => s.slug === svc.slug);
              const fromPrefix = t('price_from_prefix');
              const tile = getServiceTileColors(svc.slug);

              const basePrice = matched?.base_price ?? matched?.base_price_min;
              const displayPrice = basePrice
                ? `${fromPrefix}${formatCurrency(basePrice, lang)}₫`
                : svc.isCustom || svc.priceType === 'custom_deal'
                  ? t('price_negotiate')
                  : svc.priceType === 'quote_job'
                    ? t('price_per_task')
                    : svc.priceType === 'quote_trip'
                      ? t('price_per_trip')
                      : t('price_negotiate');

              return (
                <FadeInView
                  key={svc.id}
                  delay={Math.min(idx, 10) * 35}
                  distance={10}
                  style={{ width: cardWidth }}
                >
                  <ScalePressable
                    onPress={() => handleSelectService(svc)}
                    style={{
                      width: '100%',
                      minHeight: 138,
                      backgroundColor: isCustom ? PALETTE.brandTint : PALETTE.surface,
                      borderRadius: RADII.lg,
                      borderWidth: isCustom ? 1.5 : 0.5,
                      borderColor: isCustom ? PALETTE.brandBorder : 'rgba(15, 23, 42, 0.05)',
                      padding: 14,
                      justifyContent: 'space-between',
                      position: 'relative',
                      ...SHADOWS.card,
                    }}
                  >
                    {/* Badge Mới cho Dịch vụ khác */}
                    {isCustom && (
                      <View style={{ position: 'absolute', top: 10, right: 10 }}>
                        <Badge tone="brand" size="sm" label={t('badge_new')} />
                      </View>
                    )}

                    {/* 3D Pastel Illustrated Icon Tile */}
                    <View
                      style={{
                        width: 54,
                        height: 54,
                        borderRadius: 16,
                        backgroundColor: tile.bg,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <ServiceIcon slug={svc.slug} size={24} color={tile.accent} />
                    </View>

                    {/* Name and Price */}
                    <View style={{ marginTop: 10 }}>
                      <Text
                        style={{
                          fontSize: 13.5,
                          fontWeight: '700',
                          color: PALETTE.ink,
                          lineHeight: 18,
                        }}
                        numberOfLines={2}
                      >
                        {t(svc.nameKey)}
                      </Text>

                      <Text
                        style={{
                          fontSize: 13.5,
                          fontWeight: '800',
                          color: PALETTE.brandDeep,
                          marginTop: 5,
                          ...TABULAR_NUMS,
                        }}
                        numberOfLines={1}
                      >
                        {displayPrice}
                      </Text>
                    </View>
                  </ScalePressable>
                </FadeInView>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}
