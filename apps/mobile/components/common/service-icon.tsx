// apps/mobile/components/common/service-icon.tsx
// Unified Lucide outline SVG icon helper across Home, Services, and Booking.
// Consistent geometric strokeWeight (1.75) and clean household iconography.

import React from 'react';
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
}: {
  slug?: string;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const IconComp = getServiceIconComponent(slug);
  return <IconComp size={size} color={color} strokeWidth={strokeWidth} />;
}
