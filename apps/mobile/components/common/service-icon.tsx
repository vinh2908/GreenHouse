// apps/mobile/components/common/service-icon.tsx
// 3D glossy mini-illustration service icons with harmonious pastel tile palette
// across Home, Services, and Booking, plus crisp Lucide outline fallback.

import React from 'react';
import { Image, type ImageSourcePropType } from 'react-native';
import {
  Briefcase,
  Broom,
  HeartHandshake,
  Home,
  LayoutGrid,
  Lightbulb,
  Package,
  PawPrint,
  Shirt,
  Truck,
  UtensilsCrossed,
  Wind,
  Wrench,
  Zap,
} from 'lucide-react-native';
import { ICON_STROKE, PALETTE } from '@/theme/tokens';

export type ServiceIconComponent = React.ComponentType<{
  size?: number;
  color?: string;
  strokeWidth?: number;
}>;

const SERVICE_3D_ASSETS: Record<string, ImageSourcePropType> = {
  housekeeping_hourly: require('@/assets/images/services/housekeeping_hourly.png'),
  deep_cleaning: require('@/assets/images/services/deep_cleaning.png'),
  house_cleaning: require('@/assets/images/services/deep_cleaning.png'),
  cooking: require('@/assets/images/services/cooking.png'),
  laundry: require('@/assets/images/services/laundry.png'),
  caregiving: require('@/assets/images/services/caregiving.png'),
  pet_care: require('@/assets/images/services/pet_care.png'),
  electrician: require('@/assets/images/services/electrician.png'),
  plumber: require('@/assets/images/services/plumber.png'),
  plumbing: require('@/assets/images/services/plumber.png'),
  ac_repair: require('@/assets/images/services/ac_repair.png'),
  moving_help: require('@/assets/images/services/moving_help.png'),
  handyman: require('@/assets/images/services/handyman.png'),
  custom: require('@/assets/images/services/custom.png'),
  all: require('@/assets/images/services/all.png'),
};

export interface ServiceTileColors {
  bg: string;
  border: string;
  accent: string;
}

const SERVICE_TILE_COLORS: Record<string, ServiceTileColors> = {
  housekeeping_hourly: { bg: '#ECFDF5', border: '#D1FAE5', accent: '#15803D' },
  deep_cleaning: { bg: '#E0F2FE', border: '#BAE6FD', accent: '#0369A1' },
  house_cleaning: { bg: '#E0F2FE', border: '#BAE6FD', accent: '#0369A1' },
  cooking: { bg: '#FFF7ED', border: '#FED7AA', accent: '#C2410C' },
  laundry: { bg: '#EEF2FF', border: '#C7D2FE', accent: '#4338CA' },
  caregiving: { bg: '#FDF2F8', border: '#FBCFE8', accent: '#BE185D' },
  pet_care: { bg: '#FFFBEB', border: '#FDE68A', accent: '#B45309' },
  electrician: { bg: '#FEFCE8', border: '#FEF08A', accent: '#A16207' },
  plumber: { bg: '#EFF6FF', border: '#BFDBFE', accent: '#1D4ED8' },
  plumbing: { bg: '#EFF6FF', border: '#BFDBFE', accent: '#1D4ED8' },
  ac_repair: { bg: '#ECFEFF', border: '#A5F3FC', accent: '#0E7490' },
  moving_help: { bg: '#FFF7ED', border: '#FED7AA', accent: '#C2410C' },
  handyman: { bg: '#ECFDF5', border: '#BBF7D0', accent: '#047857' },
  custom: { bg: '#FEFCE8', border: '#FDE68A', accent: '#B45309' },
  all: { bg: '#DCFCE7', border: '#86EFAC', accent: '#15803D' },
};

export function getServiceTileColors(slug?: string): ServiceTileColors {
  return (
    (slug && SERVICE_TILE_COLORS[slug]) || { bg: '#F0FDF4', border: '#DCFCE7', accent: '#15803D' }
  );
}

export function getServiceIconComponent(slug?: string): ServiceIconComponent {
  switch (slug) {
    case 'housekeeping_hourly':
      return Broom;
    case 'deep_cleaning':
    case 'house_cleaning':
      return Home;
    case 'cooking':
      return UtensilsCrossed;
    case 'laundry':
      return Shirt;
    case 'caregiving':
      return HeartHandshake;
    case 'pet_care':
      return PawPrint;
    case 'electrician':
      return Zap;
    case 'plumber':
    case 'plumbing':
      return Wrench;
    case 'ac_repair':
      return Wind;
    case 'moving_help':
      return Package;
    case 'handyman':
      return Truck;
    case 'custom':
      return Lightbulb;
    case 'all':
      return LayoutGrid;
    default:
      return Briefcase;
  }
}

export function ServiceIcon({
  slug,
  size = 22,
  color = PALETTE.brandDeep,
  strokeWidth = ICON_STROKE,
  variant = '3d',
}: {
  slug?: string;
  size?: number;
  color?: string;
  strokeWidth?: number;
  variant?: '3d' | 'outline';
}) {
  const artwork = variant === '3d' && slug ? SERVICE_3D_ASSETS[slug] : undefined;
  if (artwork) {
    const imgSize = Math.round(size * 1.75);
    return (
      <Image source={artwork} style={{ width: imgSize, height: imgSize }} resizeMode="contain" />
    );
  }
  const IconComp = getServiceIconComponent(slug);
  return <IconComp size={size} color={color} strokeWidth={strokeWidth} />;
}
