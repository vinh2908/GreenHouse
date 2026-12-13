import { useState, useEffect, useRef, useMemo } from 'react';
import {
  formatDate,
  formatDateKey,
  formatDateWithWeekday,
  formatTime,
  isValidDateKey,
  toVnDayjs,
  vnDateKey,
  vnNow,
} from '@/utils/date-format';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Image,
  Modal,
  Switch,
  findNodeHandle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import {
  ArrowLeft,
  ArrowRight,
  MapPin,
  Calendar,
  Sparkles,
  ChevronRight,
  ChevronLeft,
  Clock,
  Check,
  Search,
  Navigation,
  Camera,
  ImagePlus,
  Trash2,
  Briefcase,
  Home,
  UtensilsCrossed,
  Shirt,
  Award,
  Heart,
  Leaf,
  ShieldCheck,
  Package,
  Wrench,
  Zap,
  Droplets,
  Lightbulb,
  HeartHandshake,
  PawPrint,
  Wind,
  Truck,
  Repeat,
  FileText,
  Star,
} from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import { Alert } from '@/components/common/app-alert';
import dayjs from 'dayjs';
import { useAuthStore } from '@/stores/auth.store';
import { ScalePressable } from '@/components/common/scale-pressable';
import {
  TimeDropdownPicker,
  DurationDropdownPicker,
  ScheduledTimePreview,
  formatDurationVi,
  getDefaultFutureTimeSlot,
  getNowVietnam,
  hasFutureTimeSlot,
} from '@/components/common/time-dropdown-picker';
import { DateTimePickerBottomSheet } from '@/components/common/date-time-bottom-sheet';
import {
  useServices,
  useCreateJob,
  useAnalyzeBooking,
  useEstimatePrice,
  useAnalyzeIssuePhoto,
  useCreateRecurringPlan,
  useValidateVoucher,
  useMyProfile,
} from '@/hooks/use-api';
import type { IssuePhotoAnalysis } from '@/hooks/use-api';
import { useResendVerification } from '@/components/common/verification-banner';
import apiClient from '@/services/api-client';
import { mapAuthErrorMessage, formatCurrency } from '@/services/i18n';
import { locationService, OsmPlace, parseVietnameseAddress } from '@/services/location.service';
import {
  Badge,
  Button,
  Input,
  Card,
  COLORS,
  PALETTE,
  RADII,
  SHADOWS,
  ScreenHeader,
  Skeleton,
  TABULAR_NUMS,
  ICON_STROKE,
  useThemeColors,
} from '@/components/ui';
import { VoucherInput } from '@/components/common/voucher-input';
import type { VoucherPreview } from '@/hooks/use-api';
import { useTranslation } from '@/hooks/use-i18n';
import { isEmailNotVerifiedError } from '@/utils/booking-email-verified-error';
import { buildServicePrefill } from '@/utils/service-prefill';
import { ServiceIcon, getServiceTileColors } from '@/components/common/service-icon';
import { StepSlideView, SuccessCheckBadge } from '@/components/common/motion';

const BOOKING_TIER_OPTIONS: Array<{
  key: 'standard' | 'plus' | 'premium';
  label: string;
  label_en: string;
  multText: string;
  desc: string;
  desc_en: string;
  multiplier: number;
}> = [
  {
    key: 'standard',
    label: 'Thường',
    label_en: 'Standard',
    multText: '×1,00',
    desc: 'Mọi thợ đều nhận',
    desc_en: 'All helpers',
    multiplier: 1.0,
  },
  {
    key: 'plus',
    label: 'Plus',
    label_en: 'Plus',
    multText: '×1,15',
    desc: 'Thợ từ 60 điểm trở lên',
    desc_en: '60+ score helpers',
    multiplier: 1.15,
  },
  {
    key: 'premium',
    label: 'Premium',
    label_en: 'Premium',
    multText: '×1,30',
    desc: 'Thợ từ 80 điểm trở lên',
    desc_en: '80+ score helpers',
    multiplier: 1.3,
  },
];

const BOOKING_TIER_RANK: Record<'standard' | 'plus' | 'premium', number> = {
  standard: 0,
  plus: 1,
  premium: 2,
};

const STEPS = [
  'booking_step_service',
  'booking_step_address',
  'booking_step_schedule',
  'booking_step_description',
  'booking_step_confirm',
];
const STEP_KEYS = STEPS;

const TIME_SLOTS = [
  '07:00',
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00',
  '20:00',
  '21:00',
  '22:00',
];

const DURATION_OPTIONS = [1, 2, 3, 4, 5, 6, 8];

type BookingServiceOption = {
  _id: string;
  name: string;
  slug: string;
  icon: string;
  description: string;
  base_price_min: number;
  pricing_model?: 'quote' | 'fixed';
  fixed_price?: number;
};

function renderServiceIcon(slug: string, size = 22, color: string = PALETTE.brandDeep) {
  return <ServiceIcon slug={slug} size={size} color={color} />;
}

export default function BookingScreen() {
  const router = useRouter();
  const { t, tService, tServiceDesc, lang, fs } = useTranslation();
  const tc = useThemeColors();
  const params = useLocalSearchParams<{
    service_id?: string;
    service_slug?: string;
    favorite_helper_id?: string;
    favorite_helper_name?: string;
    prefill_title?: string;
    prefill_description?: string;
    package_mode?: string;
    custom_service_name?: string;
    target_price?: string;
    preferred_date?: string;
    preferred_time_start?: string;
    duration_hours?: string;
    attached_photo?: string;
    auto_analyze?: string;
  }>();
  const {
    data: services,
    isLoading: isLoadingServices,
    isError: isErrorServices,
    refetch: refetchServices,
  } = useServices();
  const createJob = useCreateJob();
  const createRecurringPlan = useCreateRecurringPlan();
  const { data: myProfile } = useMyProfile();
  const { resendAndGoToOtp } = useResendVerification();
  const analyzeAI = useAnalyzeBooking();
  const estimatePrice = useEstimatePrice();
  const analyzeIssuePhoto = useAnalyzeIssuePhoto();
  const validateVoucher = useValidateVoucher();

  // ── Roadmap Phase 1: gửi riêng cho thợ yêu thích + gói định kỳ ────────────
  const [offerToFavorite, setOfferToFavorite] = useState(!!params.favorite_helper_id);
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurringFreq, setRecurringFreq] = useState<'weekly' | 'monthly'>('weekly');
  const [recurringWeekdays, setRecurringWeekdays] = useState<number[]>([
    vnNow().add(1, 'day').day(),
  ]);
  const [recurringMonthDay, setRecurringMonthDay] = useState(vnNow().add(1, 'day').date());
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherPreview, setVoucherPreview] = useState<VoucherPreview | null>(null);
  const [requestedTier, setRequestedTier] = useState<'standard' | 'plus' | 'premium'>('standard');

  const [step, setStep] = useState(params.service_id || params.custom_service_name ? 1 : 0);
  const [stepDir, setStepDir] = useState<1 | -1>(1);
  const [createdJobInfo, setCreatedJobInfo] = useState<{
    id?: string;
    title: string;
    tierLabel: string;
  } | null>(null);
  const [selectedService, setSelectedService] = useState<string>(
    params.custom_service_name ? 'custom' : (params.service_id ?? ''),
  );
  const [customServiceName, setCustomServiceName] = useState(params.custom_service_name ?? '');
  const [targetPrice, setTargetPrice] = useState(params.target_price ?? '');
  const [address, setAddress] = useState({
    full_address: '',
    ward: '',
    district: '',
    city: '',
    notes: '',
    coordinates: [0, 0] as [number, number],
  });
  const [coordsDerived, setCoordsDerived] = useState(false);

  const [isLocating, setIsLocating] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<OsmPlace[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [isAnalyzingPhoto, setIsAnalyzingPhoto] = useState(false);
  const searchSeqRef = useRef(0);
  const searchTimeoutRef = useRef<any>(null);
  const [date, setDate] = useState(vnDateKey(1));
  const [dateChip, setDateChip] = useState<'today' | 'tomorrow' | 'sat' | 'sun' | null>('tomorrow');
  const [timeSlot, setTimeSlot] = useState(() => getDefaultFutureTimeSlot(vnDateKey(1)));
  const [duration, setDuration] = useState(3);
  const [unitQuantity, setUnitQuantity] = useState(1);
  const [dateTimePickerOpen, setDateTimePickerOpen] = useState(false);
  const [bottomSheetInitialTab, setBottomSheetInitialTab] = useState<'date' | 'time'>('date');
  const [customTimeOpen, setCustomTimeOpen] = useState(false);
  const [customTimeInput, setCustomTimeInput] = useState('');
  const [isCustomDuration, setIsCustomDuration] = useState(false);
  const [customHours, setCustomHours] = useState(1);
  const [customMinutes, setCustomMinutes] = useState(30);
  const autoAnalyzedUriRef = useRef<string | null>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [aiInput, setAiInput] = useState('');
  const [aiSuggestion, setAiSuggestion] = useState<{
    service_type?: string;
    service_name?: string;
    estimated_duration_hours?: number;
    num_workers?: number;
    tasks?: string[];
    price_min?: number;
    price_max?: number;
    confidence?: number;
    notes?: string;
    mock?: boolean;
    note?: string;
    source?: string;
  } | null>(null);
  const [priceEstimate, setPriceEstimate] = useState<{
    price_min: number;
    price_max: number;
  } | null>(null);
  // Feature 17: kết quả phân tích ảnh sự cố bằng AI Vision
  const [photoAnalysis, setPhotoAnalysis] = useState<IssuePhotoAnalysis | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const scrollRef = useRef<ScrollView>(null);

  // A20/G15: vị trí từng ô để cuộn tới đúng ô lỗi thay vì về đầu trang.
  const fieldRefs = useRef<Record<string, View | null>>({});

  const scrollToField = (key: string) => {
    const node = fieldRefs.current[key];
    const scroll = scrollRef.current;
    if (!node || !scroll) {
      scroll?.scrollTo({ y: 0, animated: true });
      return;
    }
    // S1: measureLayout cần node handle (số) của ScrollView, KHÔNG phải chính
    // ref object — truyền thẳng ref (cast sang number) là sai API, đo luôn
    // thất bại rồi rơi về đầu trang qua onFail.
    const scrollHandle = findNodeHandle(scroll);
    if (scrollHandle == null) {
      scroll.scrollTo({ y: 0, animated: true });
      return;
    }
    node.measureLayout(
      scrollHandle,
      (_x, y) => {
        scroll.scrollTo({ y: Math.max(0, y - 12), animated: true });
      },
      () => {
        scroll.scrollTo({ y: 0, animated: true });
      },
    );
  };

  // B3/P1-32: thời lượng luôn kẹp 0.5–12h (API duration_hours @Min(0.5)/@Max(12))
  const clampDurationHours = (h: number) =>
    Math.min(Math.max(typeof h === 'number' && !isNaN(h) ? h : 3, 0.5), 12);

  // Kiểm tra lịch chung cho step 2 và submit (cả đơn lẻ lẫn gói định kỳ —
  // P1-33: nhánh recurring trước đây bỏ qua check này). Trả về i18n key lỗi
  // hoặc null khi hợp lệ. Bao gồm: B2 (ngày invalid), B5 (quá khứ, grace
  // 1 phút như sheet/submit), P1-29 (khung 07:00–22:00), P1-28 (vượt nửa đêm).
  const validateSchedule = (): string | null => {
    if (!date || !timeSlot) return 'booking_time_validation_error';
    if (!isValidDateKey(date)) return 'booking_invalid_date_error';
    const start = toVnDayjs(`${date} ${timeSlot}`);
    if (!start.isValid()) return 'booking_invalid_date_error';
    if (start.isBefore(vnNow().subtract(1, 'minute'))) return 'booking_time_past_error';
    const [sh, sm] = timeSlot.split(':').map(Number);
    const startMin = sh * 60 + sm;
    if (isNaN(startMin) || startMin < 7 * 60 || startMin > 22 * 60) {
      return 'booking_time_window_error';
    }
    const durMins = Math.round(clampDurationHours(duration) * 60);
    if (startMin + durMins >= 24 * 60) return 'booking_midnight_cross_error';
    return null;
  };

  const clearFieldError = (f: string) => {
    setFieldErrors(prev => {
      if (!prev[f]) return prev;
      const next = { ...prev };
      delete next[f];
      return next;
    });
  };

  useEffect(() => {
    if (params.custom_service_name) {
      setSelectedService('custom');
      setCustomServiceName(params.custom_service_name);
      if (params.target_price) setTargetPrice(params.target_price.replace(/[^0-9]/g, ''));
      setStep(1);
    } else if (params.service_id) {
      setSelectedService(params.service_id);
      setStep(1);
    } else {
      setSelectedService('');
      setStep(0);
    }
    // Prefill ngày giờ nếu có — chỉ nhận giá trị HỢP LỆ, còn lại giữ mặc định
    // (ngày mai). Ngày 'Invalid Date' hoặc sai dạng trước đây ghi thẳng vào
    // state rồi bị API @IsDateString() từ chối ở bước 5/5.
    if (params.preferred_date) {
      if (isValidDateKey(params.preferred_date)) {
        setDate(params.preferred_date);
        if (params.preferred_date === vnDateKey()) setDateChip('today');
        else if (params.preferred_date === vnDateKey(1)) setDateChip('tomorrow');
        else setDateChip(null);
      } else {
        setDate(vnDateKey(1));
        setDateChip('tomorrow');
      }
    }
    if (typeof params.preferred_time_start === 'string' && params.preferred_time_start) {
      // Chỉ nhận HH:mm trong khung làm việc 07:00–22:00 (P1-29)
      const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(params.preferred_time_start.trim());
      if (m) {
        const total = Number(m[1]) * 60 + Number(m[2]);
        if (total >= 7 * 60 && total <= 22 * 60) {
          setTimeSlot(params.preferred_time_start.trim());
          if (!TIME_SLOTS.includes(params.preferred_time_start.trim())) {
            setCustomTimeInput(params.preferred_time_start.trim());
          }
        }
      }
    }
    if (params.duration_hours) {
      const parsedDur = parseFloat(params.duration_hours);
      if (!isNaN(parsedDur)) {
        // B3: kẹp 0.5–12h (0.25h hay 16h đều không lọt qua)
        const clamped = Math.min(Math.max(parsedDur, 0.5), 12);
        setDuration(clamped);
        if (![1, 2, 3, 4].includes(clamped)) {
          setIsCustomDuration(true);
          const h = Math.floor(clamped);
          const m = Math.round((clamped - h) * 60);
          setCustomHours(h);
          setCustomMinutes(m);
        }
      }
    }
    if (params.attached_photo) {
      setPhotos([params.attached_photo]);
      setStep(3); // Bước 3: Mô tả & Ảnh sự cố
    }
    // Đặt lại / đặt từ thợ yêu thích: điền sẵn tiêu đề + mô tả của đơn cũ
    if (params.prefill_title) setTitle(params.prefill_title);
    if (params.prefill_description) setDescription(params.prefill_description);
    if (params.package_mode === 'recurring') setIsRecurring(true);
  }, [
    params.service_id,
    params.service_slug,
    params.custom_service_name,
    params.target_price,
    params.preferred_date,
    params.preferred_time_start,
    params.duration_hours,
    params.attached_photo,
    params.prefill_title,
    params.prefill_description,
    params.package_mode,
  ]);

  useEffect(() => {
    if (!params.attached_photo) {
      autoAnalyzedUriRef.current = null;
      return;
    }
    if (
      params.attached_photo &&
      params.auto_analyze === '1' &&
      !isLoadingServices &&
      autoAnalyzedUriRef.current !== params.attached_photo
    ) {
      autoAnalyzedUriRef.current = params.attached_photo;
      void handleAnalyzeIssuePhoto(params.attached_photo);
    }
  }, [params.attached_photo, params.auto_analyze, isLoadingServices]);

  const resetForm = () => {
    setStep(0);
    setSelectedService('');
    setAddress({
      full_address: '',
      ward: '',
      district: '',
      city: '',
      notes: '',
      coordinates: [0, 0],
    });
    setCoordsDerived(false);
    setDate(vnDateKey(1));
    setDateChip('tomorrow');
    setTimeSlot('09:00');
    setDuration(3);
    setUnitQuantity(1);
    setTitle('');
    setDescription('');
    setPhotos([]);
    setAiInput('');
    setAiSuggestion(null);
    setPriceEstimate(null);
    setPhotoAnalysis(null);
    setVoucherCode('');
    setVoucherPreview(null);
    setIsRecurring(false);
    setOfferToFavorite(false);
    setRequestedTier('standard');
    setSearchQuery('');
    setSearchResults([]);
    autoAnalyzedUriRef.current = null;
  };

  const svcList = services && services.length > 0 ? services : [];
  const selectedServiceData = svcList.find(s => s._id === selectedService);
  // Feature 7: dịch vụ giá cam kết — giá cố định, không qua vòng báo giá
  const isFixedPriceService =
    selectedServiceData?.pricing_model === 'fixed' && (selectedServiceData?.fixed_price ?? 0) > 0;

  const requestedTierMultiplier =
    BOOKING_TIER_OPTIONS.find(opt => opt.key === requestedTier)?.multiplier ?? 1.0;

  const currentEstimateAmount = useMemo(() => {
    if (selectedServiceData?.fixed_price) return selectedServiceData.fixed_price;
    const svcBase =
      (selectedServiceData as any)?.base_price || selectedServiceData?.base_price_min || 0;
    if (svcBase > 0) {
      const unit = (selectedServiceData as any)?.pricing_unit || 'job';
      const dur = Number(duration) > 0 ? Number(duration) : 2;
      let baseTotal = Math.round(svcBase);
      if (unit === 'hour') baseTotal = Math.round(svcBase * dur);
      else if (unit === 'kg') {
        const qty = selectedServiceData?.slug === 'laundry' ? unitQuantity : 1;
        baseTotal = Math.max(50000, Math.round(svcBase * qty));
      }
      return Math.round(baseTotal * requestedTierMultiplier);
    }
    if (priceEstimate?.price_max) {
      return Math.round(priceEstimate.price_max * requestedTierMultiplier);
    }
    if (targetPrice) {
      const p = Number(String(targetPrice).replace(/[^0-9]/g, ''));
      if (p > 0) return Math.round(p * requestedTierMultiplier);
    }
    return 0;
  }, [
    selectedServiceData,
    priceEstimate,
    targetPrice,
    duration,
    unitQuantity,
    requestedTierMultiplier,
  ]);

  // Khi giá ước tính thay đổi sau khi đã áp voucher thì tính lại preview ngay
  useEffect(() => {
    if (voucherCode && voucherPreview) {
      validateVoucher
        .mutateAsync({
          code: voucherCode,
          amount: currentEstimateAmount || 0,
        })
        .then(res => {
          setVoucherPreview(res);
        })
        .catch((err: any) => {
          // P1-25: voucher không còn hợp lệ với giá mới thì phải GỠ khỏi
          // đơn — giữ lại sẽ tạo job kèm voucher_code rồi fail ở lúc thanh
          // toán (redeemForJob). Báo rõ lý do cho khách.
          const msg = err?.response?.data?.message;
          setVoucherCode('');
          setVoucherPreview(null);
          Toast.show({
            type: 'error',
            text1: lang === 'en' ? 'Voucher removed' : 'Đã gỡ mã giảm giá',
            text2:
              typeof msg === 'string'
                ? msg
                : lang === 'en'
                  ? 'This voucher no longer applies to the current estimate.'
                  : 'Mã này không còn áp dụng được với giá ước tính hiện tại.',
          });
        });
    }
  }, [currentEstimateAmount]);

  // ── Photo Pickers for Step 3 ───────────────────────────────────────────────
  const handleTakeJobPhoto = async () => {
    try {
      // B14: camera không hỗ trợ trên web → chọn ảnh từ thư viện (mẫu home.tsx)
      if (Platform.OS === 'web') {
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          allowsEditing: true,
          aspect: [4, 3],
          quality: 0.8,
        });
        if (!result.canceled && result.assets[0]?.uri) {
          setPhotos(prev => [...prev, result.assets[0].uri].slice(0, 6));
        }
        return;
      }
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Toast.show({ type: 'error', text1: t('booking_toast_camera_perm') });
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.45,
      });
      if (!result.canceled && result.assets[0]?.uri) {
        setPhotos(prev => [...prev, result.assets[0].uri].slice(0, 6));
      }
    } catch {
      Toast.show({ type: 'error', text1: t('booking_toast_camera_error') });
    }
  };

  const handlePickJobPhoto = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          Toast.show({ type: 'error', text1: t('booking_toast_gallery_perm') });
          return;
        }
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsMultipleSelection: true,
        selectionLimit: 6,
        quality: 0.45,
      });
      if (!result.canceled && result.assets.length > 0) {
        const uris = result.assets.map(a => a.uri);
        setPhotos(prev => [...prev, ...uris].slice(0, 6));
      }
    } catch {
      Toast.show({ type: 'error', text1: t('booking_toast_gallery_error') });
    }
  };

  // ── Feature 17: Phân tích ảnh sự cố bằng AI Vision ─────────────────────────
  // Nếu đã có ảnh trong photos: phân tích ngay photos[0].
  // Nếu chưa có ảnh: mở picker để chọn 1 ảnh, thêm vào photos rồi phân tích.
  const handleAnalyzeIssuePhoto = async (explicitUri?: unknown) => {
    const unavailableToast = (msg?: string) =>
      Toast.show({
        type: 'info',
        text1: t('booking_ai_photo_failed_title'),
        text2: msg || t('booking_ai_photo_failed_desc'),
      });

    setIsAnalyzingPhoto(true);
    try {
      let targetUri: string | undefined =
        typeof explicitUri === 'string' && explicitUri.trim() ? explicitUri.trim() : undefined;
      let assetBase64: string | undefined;
      let assetMimeType: string | undefined;

      if (!targetUri && photos.length > 0) {
        // Đã có ảnh trong danh sách: phân tích ngay ảnh đầu tiên
        targetUri = photos[0];
      } else if (!targetUri) {
        // Chưa có ảnh: mở thư viện ảnh
        if (Platform.OS !== 'web') {
          const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (status !== 'granted') {
            Toast.show({ type: 'error', text1: t('booking_toast_gallery_perm') });
            setIsAnalyzingPhoto(false);
            return;
          }
        }

        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          allowsMultipleSelection: false,
          quality: 0.45,
          base64: true,
        });

        if (result.canceled || !result.assets[0]?.uri) {
          Toast.show({
            type: 'info',
            text1: t('booking_ai_photo_no_select_title'),
            text2: t('booking_ai_photo_no_select_desc'),
          });
          setIsAnalyzingPhoto(false);
          return;
        }

        const asset = result.assets[0];
        targetUri = asset.uri;
        assetBase64 = asset.base64 ?? undefined;
        assetMimeType = asset.mimeType;
        setPhotos(prev => [...prev, targetUri!].slice(0, 6));
      }

      if (!targetUri) {
        unavailableToast(t('booking_ai_photo_path_error'));
        return;
      }

      let base64: string | undefined = assetBase64;
      let mimeType: string = assetMimeType || 'image/jpeg';

      // 1. Kiểm tra nếu là Data URL
      if (!base64 && targetUri.startsWith('data:')) {
        const parts = targetUri.split(',');
        base64 = parts[1];
        const matchMime = parts[0].match(/:(.*?);/);
        if (matchMime) mimeType = matchMime[1];
      }

      // 2. Thử đọc native FileSystem (kèm copy fallback cho Android content:// URI)
      if (!base64 && Platform.OS !== 'web' && FileSystem.readAsStringAsync) {
        try {
          base64 = await FileSystem.readAsStringAsync(targetUri, {
            encoding: FileSystem.EncodingType.Base64,
          });
        } catch {
          try {
            if (FileSystem.copyAsync && FileSystem.cacheDirectory) {
              const tmpPath = `${FileSystem.cacheDirectory}ai_issue_${Date.now()}.jpg`;
              await FileSystem.copyAsync({ from: targetUri, to: tmpPath });
              base64 = await FileSystem.readAsStringAsync(tmpPath, {
                encoding: FileSystem.EncodingType.Base64,
              });
              mimeType = 'image/jpeg';
            }
          } catch {
            /* ignore */
          }
        }
      }

      // 3. Dự phòng đọc base64 trên trình duyệt Web (blob URI / fetch) + tự động thu nhỏ ảnh lớn
      if (!base64 && typeof fetch !== 'undefined') {
        try {
          const resp = await fetch(targetUri);
          const blob = await resp.blob();
          if (blob.type) mimeType = blob.type;
          const doc = (globalThis as any).document;
          const WinImage = (globalThis as any).Image;
          if (Platform.OS === 'web' && doc && WinImage) {
            base64 = await new Promise<string>((resolve, reject) => {
              const url = URL.createObjectURL(blob);
              const img = new WinImage();
              img.onload = () => {
                try {
                  const maxDim = 1280;
                  let w = img.width || 800;
                  let h = img.height || 600;
                  if (w > maxDim || h > maxDim) {
                    const ratio = Math.min(maxDim / w, maxDim / h);
                    w = Math.round(w * ratio);
                    h = Math.round(h * ratio);
                  }
                  const canvas = doc.createElement('canvas');
                  canvas.width = w;
                  canvas.height = h;
                  const ctx = canvas.getContext('2d');
                  ctx.drawImage(img, 0, 0, w, h);
                  const dataUrl: string = canvas.toDataURL('image/jpeg', 0.75);
                  mimeType = 'image/jpeg';
                  URL.revokeObjectURL(url);
                  resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl);
                } catch (e) {
                  URL.revokeObjectURL(url);
                  reject(e);
                }
              };
              img.onerror = (e: unknown) => {
                URL.revokeObjectURL(url);
                reject(e);
              };
              img.src = url;
            });
          } else {
            base64 = await new Promise<string>((resolve, reject) => {
              const reader = new (globalThis as any).FileReader();
              reader.onloadend = () => {
                const resStr = (reader.result as string) || '';
                resolve(resStr.includes(',') ? resStr.split(',')[1] : resStr);
              };
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
          }
        } catch (fetchErr) {
          console.warn('Web blob read error:', fetchErr);
        }
      }

      if (!base64) {
        unavailableToast(t('booking_ai_photo_read_error'));
        return;
      }

      if (base64.length > 7_500_000) {
        unavailableToast(
          lang === 'en'
            ? 'Photo is too large for AI analysis. Please pick a smaller image.'
            : 'Ảnh dung lượng quá lớn để phân tích AI. Bạn vui lòng chọn ảnh nhẹ hơn hoặc thử chụp lại nhé.',
        );
        return;
      }

      if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
        mimeType = 'image/jpeg';
      }

      const { data } = await analyzeIssuePhoto.mutateAsync({
        image_base64: base64,
        mime_type: mimeType,
      });
      const res = (data?.data ?? data) as IssuePhotoAnalysis;
      if (res?.available) {
        setPhotoAnalysis(res);
        if (res.detected_issue) {
          setTitle(prev => (prev.trim() ? prev : res.detected_issue!.trim()));
        }
        if (res.description_draft) setDescription(res.description_draft);
        if (res.suggested_service_slug) {
          const SLUG_ALIAS: Record<string, string[]> = {
            plumbing: ['plumber', 'plumbing'],
            plumber: ['plumber', 'plumbing'],
            deep_cleaning: ['deep_cleaning', 'house_cleaning'],
            house_cleaning: ['deep_cleaning', 'house_cleaning'],
            housekeeping_daily: ['housekeeping_hourly'],
            housekeeping_periodic: ['housekeeping_hourly'],
            appliance: ['electrician', 'ac_repair'],
            locksmith: ['handyman', 'electrician'],
          };
          const candidates = SLUG_ALIAS[res.suggested_service_slug] ?? [res.suggested_service_slug];
          const svc = svcList.find(s => candidates.includes(s.slug));
          if (svc) {
            if (selectedService && selectedService !== svc._id) {
              const currentSvc = svcList.find(s => s._id === selectedService);
              Alert.alert(
                t('booking_ai_suggest_change_title'),
                t('booking_ai_suggest_change_desc', {
                  newSvc: tService(svc),
                  oldSvc: tService(currentSvc) || (lang === 'en' ? 'other' : 'khác'),
                }),
                [
                  { text: t('booking_keep_current_svc'), style: 'cancel' },
                  {
                    text: t('booking_change_to_svc', { name: tService(svc) }),
                    onPress: () => setSelectedService(svc._id),
                  },
                ],
              );
            } else {
              setSelectedService(svc._id);
            }
          } else {
            // Item 7: AI suggests a service slug not found in catalog -> inform user and switch to custom service
            const customName = res.suggested_service_name || res.suggested_service_slug;
            Alert.alert(
              t('booking_ai_service_tip_title'),
              t('booking_ai_service_tip_desc', { name: customName }),
              [
                {
                  text: t('common_confirm'),
                  onPress: () => {
                    setSelectedService('custom');
                    setCustomServiceName(customName);
                  },
                },
              ],
            );
            setSelectedService('custom');
            setCustomServiceName(customName);
          }
        }
        Toast.show({
          type: 'success',
          text1: t('booking_ai_photo_success_title'),
          text2: t('booking_ai_photo_success_desc'),
        });
      } else {
        // B78: hiển thị lý do phù hợp theo reason từ server
        const reasonMsg =
          res?.reason === 'no_api_key'
            ? lang === 'en'
              ? 'AI analysis is not configured yet (no API key). The photo is attached; please describe the issue briefly.'
              : 'Tính năng chưa khả dụng (chưa cấu hình AI). Ảnh đã được đính kèm, bạn vui lòng mô tả ngắn gọn giúp mình nhé!'
            : res?.reason === 'invalid_image'
              ? lang === 'en'
                ? 'The issue photo is invalid. Please retake a clearer photo.'
                : 'Ảnh sự cố không hợp lệ. Vui lòng chụp lại ảnh rõ hơn.'
              : res?.reason === 'unsupported'
                ? lang === 'en'
                  ? 'This image format is not supported for AI analysis. Please use JPG, PNG or WEBP.'
                  : 'Định dạng ảnh chưa được hỗ trợ phân tích. Vui lòng dùng ảnh JPG, PNG hoặc WEBP.'
                : res?.message;
        unavailableToast(reasonMsg);
      }
    } catch (err: any) {
      console.warn('AI issue photo analysis error:', err);
      unavailableToast(err?.response?.data?.message || err?.message);
    } finally {
      setIsAnalyzingPhoto(false);
    }
  };

  // ── Goong Maps GPS & Search Handlers ────────────────────────────────────
  const handleGetLiveLocation = async () => {
    setIsLocating(true);
    let timer: any;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('LOCATION_TIMEOUT')), 6000);
      });
      const details = await Promise.race([
        locationService.getCurrentLocationDetails(),
        timeoutPromise,
      ]);
      if (details) {
        const parsed = parseVietnameseAddress(details.full_address || details.road, details);
        setAddress(prev => ({
          ...prev,
          full_address: parsed.road || details.road || details.full_address || '',
          ward: parsed.ward || details.ward || '',
          district: parsed.district || details.district || '',
          city: parsed.city || details.city || '',
          coordinates: details.coordinates || prev.coordinates,
        }));
        setCoordsDerived(true);
        Toast.show({
          type: 'success',
          text1: t('booking_gps_located_title'),
          text2: parsed.full_address || details.full_address,
        });
      } else {
        Toast.show({
          type: 'info',
          text1: t('booking_gps_auto_fail_title'),
          text2: t('booking_gps_auto_fail_desc'),
        });
      }
    } catch {
      Toast.show({
        type: 'info',
        text1: t('booking_gps_fail_title'),
        text2: t('booking_gps_fail_desc'),
      });
    } finally {
      if (timer) clearTimeout(timer);
      setIsLocating(false);
    }
  };

  const handleSearchAddress = (text: string) => {
    setSearchQuery(text);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    if (text.trim().length < 2) {
      setSearchResults([]);
      setIsSearching(false);
      setHasSearched(false);
      return;
    }
    setIsSearching(true);
    setHasSearched(false);
    const seq = ++searchSeqRef.current;
    searchTimeoutRef.current = setTimeout(async () => {
      try {
        const currentCoords =
          address.coordinates?.[0] && address.coordinates?.[1]
            ? { latitude: address.coordinates[1], longitude: address.coordinates[0] }
            : locationService.getCachedCoordinates();
        const results = await locationService.searchPlaces(text, currentCoords);
        if (seq === searchSeqRef.current) {
          setSearchResults(results);
          setHasSearched(true);
        }
      } catch {
        if (seq === searchSeqRef.current) {
          setSearchResults([]);
          setHasSearched(true);
        }
      } finally {
        if (seq === searchSeqRef.current) {
          setIsSearching(false);
        }
      }
    }, 350);
  };

  const handleSelectOsmPlace = (place: OsmPlace) => {
    setSearchResults([]);
    setHasSearched(false);
    setSearchQuery(place.display_name);
    if (place.lat && place.lon) {
      locationService.setCachedCoordinates({
        latitude: parseFloat(place.lat),
        longitude: parseFloat(place.lon),
      });
    }
    const addr = place.address || {};
    const house = addr.house_number ? `${addr.house_number} ` : '';
    let road = addr.road || addr.pedestrian || addr.suburb || '';
    let ward =
      addr.suburb || addr.quarter || addr.neighbourhood || addr.village || addr.commune || '';
    let district = addr.city_district || addr.district || addr.county || addr.borough || '';
    let city = addr.city || addr.state || addr.province || '';

    // 1. Nhận diện theo tiền tố hành chính tiếng Việt nếu có
    if (!district && place.display_name) {
      const matchDistrict = place.display_name.match(/(?:Quận|Huyện|Thị xã)\s+([^,]+)/i);
      if (matchDistrict) {
        district = matchDistrict[0].trim();
      }
    }
    if (!ward && place.display_name) {
      const matchWard = place.display_name.match(/(?:Phường|Xã|Thị trấn)\s+([^,]+)/i);
      if (matchWard) {
        ward = matchWard[0].trim();
      }
    }
    if (!city && place.display_name) {
      const matchCity = place.display_name.match(/(?:Thành phố|Tỉnh|TP\.?)\s+([^,]+)/i);
      if (matchCity) {
        city = matchCity[0].trim();
      }
    }

    // 2. Dự phòng phân tách token từ phải sang trái khi địa chỉ không có tiền tố hành chính (vd Đà Nẵng)
    // Ví dụ: "254, Nguyễn Văn Linh, Phường Thạc Gián, Thanh Khê, Đà Nẵng, 550000, Việt Nam"
    if (place.display_name) {
      const tokens = place.display_name
        .split(',')
        .map(s => s.trim())
        .filter(
          s =>
            s.length > 0 &&
            !/^\d{4,6}$/.test(s) &&
            !/^Việt\s*Nam$/i.test(s) &&
            !/^Vietnam$/i.test(s),
        );

      if (tokens.length >= 1 && !city) {
        city = tokens[tokens.length - 1];
      }
      if (tokens.length >= 2 && !district) {
        district = tokens[tokens.length - 2];
      }
      if (tokens.length >= 3 && !ward) {
        ward = tokens[tokens.length - 3];
      }
      if (!road && tokens.length > 0) {
        road = tokens[0];
      }
    }

    const street = `${house}${road}`.trim() || place.display_name.split(',')[0].trim();
    const full_address = street || place.display_name.split(',').slice(0, 2).join(', ').trim();

    const parsed = parseVietnameseAddress(place.display_name, {
      road: street,
      ward,
      district,
      city,
      coordinates: [parseFloat(place.lon), parseFloat(place.lat)],
    });

    setAddress(prev => ({
      ...prev,
      full_address: parsed.road || street || '',
      ward: parsed.ward || ward || '',
      district: parsed.district || district || '',
      city: parsed.city || city || '',
      coordinates: [parseFloat(place.lon), parseFloat(place.lat)],
    }));
    setCoordsDerived(true);

    setSearchQuery('');
    setSearchResults([]);
    Toast.show({
      type: 'success',
      text1: t('booking_toast_map_selected'),
      text2:
        parsed.full_address || full_address || place.display_name.split(',').slice(0, 2).join(', '),
    });
  };

  const ensureResolvedCoordinates = async (
    currentAddr: typeof address,
  ): Promise<[number, number] | null> => {
    if (
      coordsDerived &&
      currentAddr.coordinates &&
      (currentAddr.coordinates[0] !== 0 || currentAddr.coordinates[1] !== 0)
    ) {
      return currentAddr.coordinates;
    }
    const queryParts = [
      currentAddr.full_address,
      currentAddr.ward,
      currentAddr.district,
      currentAddr.city,
    ].filter(Boolean);
    if (!queryParts.length) return null;
    const queryStr = queryParts.join(', ');
    const currentCoords =
      currentAddr.coordinates?.[0] && currentAddr.coordinates?.[1]
        ? { latitude: currentAddr.coordinates[1], longitude: currentAddr.coordinates[0] }
        : locationService.getCachedCoordinates();
    try {
      const places = await locationService.searchPlaces(queryStr, currentCoords);
      if (places && places.length > 0) {
        const p = places[0];
        const newCoords: [number, number] = [parseFloat(p.lon), parseFloat(p.lat)];
        setAddress(prev => ({ ...prev, coordinates: newCoords }));
        setCoordsDerived(true);
        return newCoords;
      }
    } catch {
      /* ignore */
    }
    return null;
  };

  const handleAiAnalyze = async () => {
    if (!aiInput.trim()) return;
    try {
      const { data } = await analyzeAI.mutateAsync(aiInput);
      const result = data.data;
      setAiSuggestion(result);

      if (result.service_type) {
        const svc = svcList.find(
          s =>
            s.slug === result.service_type ||
            s.name.toLowerCase().includes(result.service_type.toLowerCase()),
        );
        if (svc) {
          if (selectedService && selectedService !== svc._id) {
            const currentSvc = svcList.find(s => s._id === selectedService);
            Alert.alert(
              t('booking_ai_suggest_change_title'),
              t('booking_ai_suggest_desc', {
                newSvc: tService(svc),
                currentSvc: currentSvc ? tService(currentSvc) : lang === 'en' ? 'other' : 'khác',
              }),
              [
                { text: t('booking_keep_current_svc'), style: 'cancel' },
                {
                  text: t('booking_change_to_svc', { name: tService(svc) }),
                  onPress: () => setSelectedService(svc._id),
                },
              ],
            );
          } else {
            setSelectedService(svc._id);
          }
        } else {
          const fallbackSvc = svcList.find(s =>
            result.service_type.includes('clean')
              ? s.slug.includes('clean') || s.slug.includes('housekeeping')
              : result.service_type.includes('cook')
                ? s.slug.includes('cook')
                : result.service_type.includes('repair') ||
                    result.service_type.includes('electric') ||
                    result.service_type.includes('chay') ||
                    result.service_type.includes('dien')
                  ? s.slug.includes('electric') || s.slug.includes('plumb') || s.slug.includes('ac')
                  : true,
          );
          if (fallbackSvc) {
            if (selectedService && selectedService !== fallbackSvc._id) {
              const currentSvc = svcList.find(s => s._id === selectedService);
              Alert.alert(
                t('booking_ai_suggest_change_title'),
                t('booking_ai_suggest_desc', {
                  newSvc: tService(fallbackSvc),
                  currentSvc: currentSvc ? tService(currentSvc) : lang === 'en' ? 'other' : 'khác',
                }),
                [
                  { text: t('booking_keep_current_svc'), style: 'cancel' },
                  {
                    text: t('booking_change_to_svc', { name: tService(fallbackSvc) }),
                    onPress: () => setSelectedService(fallbackSvc._id),
                  },
                ],
              );
            } else {
              setSelectedService(fallbackSvc._id);
            }
          }
        }
      }

      if (result.estimated_duration_hours) {
        // P1-32: giữ số lẻ (1.5h không làm tròn thành 2h), kẹp 0.5–12h
        setDuration(Math.min(Math.max(result.estimated_duration_hours, 0.5), 12));
      }

      if (result.service_name || result.tasks) {
        setTitle(result.service_name || aiInput.slice(0, 60));
        const tasksPrefix =
          lang === 'en' ? '\n\nTasks to perform:\n• ' : '\n\nCác hạng mục cần làm:\n• ';
        const notesPrefix = lang === 'en' ? '\n\nGhi chú: ' : '\n\nGhi chú: ';
        const tasksList = result.tasks?.length ? `${tasksPrefix}${result.tasks.join('\n• ')}` : '';
        const notesStr = result.notes ? `${notesPrefix}${result.notes}` : '';
        setDescription(`${aiInput}${tasksList}${notesStr}`);
      }

      Toast.show({
        type: 'success',
        text1: t('booking_ai_desc_success_title'),
        text2: t('booking_ai_desc_success_desc'),
      });
    } catch {
      Toast.show({ type: 'error', text1: t('booking_ai_desc_fail') });
    }
  };

  const handleEstimatePrice = async () => {
    if (!description || !selectedService) return;
    try {
      const svc = svcList.find(s => s._id === selectedService);
      const { data } = await estimatePrice.mutateAsync({
        description,
        service_type: svc?.slug,
      });
      setPriceEstimate(data.data);
    } catch {
      /* ignore */
    }
  };

  // P0-7: tài khoản chưa xác minh email thì server chặn tạo đơn — hiện hộp
  // thoại kèm nút gửi lại mã (đưa sang màn OTP) thay vì lỗi trần ở cuối submit.
  const promptVerifyBeforeBooking = (email?: string) => {
    if (!email?.trim()) {
      Toast.show({ type: 'error', text1: t('verify_banner_no_email') });
      return;
    }
    Alert.alert(t('booking_verify_title'), t('booking_verify_desc'), [
      { text: t('common_cancel'), style: 'cancel' },
      {
        text: t('booking_verify_resend'),
        onPress: async () => {
          try {
            await resendAndGoToOtp(email);
          } catch (err: unknown) {
            const raw = (err as { response?: { data?: { message?: unknown } } })?.response?.data
              ?.message;
            Toast.show({
              type: 'error',
              text1:
                mapAuthErrorMessage(raw, lang) ??
                (lang === 'en'
                  ? 'Could not resend the code. Please try again.'
                  : 'Không gửi lại được mã. Vui lòng thử lại.'),
            });
          }
        },
      },
    ]);
  };

  const handleSubmit = async () => {
    if (!useAuthStore.getState().isAuthenticated) {
      Toast.show({
        type: 'info',
        text1: t('booking_login_required_title'),
        text2: t('booking_login_required_desc'),
      });
      router.push('/(auth)/login');
      return;
    }

    // P0-7: kiểm tra xác minh TRƯỚC khi submit — chỉ chặn khi biết chắc chưa
    // xác minh (profile store đều có is_verified); chưa rõ thì để server quyết.
    const verifyState = myProfile ?? useAuthStore.getState().user;
    if (verifyState && verifyState.is_verified === false) {
      promptVerifyBeforeBooking((verifyState as { email?: string }).email);
      return;
    }

    let currentServiceId = selectedService;
    if (!currentServiceId) {
      const defaultSvc = svcList[0];
      currentServiceId = defaultSvc._id;
      setSelectedService(currentServiceId);
    }

    const hasFullAddress = address.full_address.trim().length > 0;
    const hasDistrictOrFallback =
      address.district.trim().length > 0 || (address.ward?.trim() && address.city?.trim());
    if (!hasFullAddress || !hasDistrictOrFallback) {
      Toast.show({
        type: 'error',
        text1: t('booking_address_validation_error'),
      });
      setStep(1);
      return;
    }

    // [Lỗi 7 Fix]: Đảm bảo tọa độ được đồng bộ từ địa chỉ, không dùng tọa độ Bến Thành [106.6983, 10.7725]
    let currentCoords = address.coordinates;
    if (!coordsDerived || !currentCoords || (currentCoords[0] === 0 && currentCoords[1] === 0)) {
      const resolved = await ensureResolvedCoordinates(address);
      if (resolved) {
        currentCoords = resolved;
      } else {
        Toast.show({
          type: 'error',
          text1: t('booking_coords_unconfirmed_title'),
          text2: t('booking_coords_unconfirmed_desc'),
        });
        setStep(1);
        return;
      }
    }

    if (!date || !timeSlot) {
      Toast.show({ type: 'error', text1: t('booking_time_validation_error') });
      setStep(2);
      return;
    }
    // B2/P1-33: kiểm tra lịch DÙNG CHUNG cho cả đơn lẻ lẫn gói định kỳ
    // (ngày invalid, quá khứ, ngoài khung 07–22, vượt nửa đêm) — trước đây
    // nhánh recurring return sớm nên bỏ qua mọi check này.
    const scheduleError = validateSchedule();
    if (scheduleError) {
      setFieldErrors({ timeSlot: t(scheduleError) });
      Toast.show({ type: 'error', text1: t(scheduleError) });
      setStep(2);
      return;
    }
    if (!title.trim() || !description.trim()) {
      Toast.show({ type: 'error', text1: t('booking_title_desc_required') });
      setStep(3);
      return;
    }

    const jobAddress = {
      full_address: address.full_address.trim(),
      ward: address.ward?.trim() || undefined,
      district: address.district?.trim() || undefined,
      city: address.city?.trim() || undefined,
      notes: address.notes?.trim() || undefined,
      location: { type: 'Point', coordinates: currentCoords },
    };

    try {
      // ── Gói định kỳ: tạo kế hoạch lặp thay vì 1 đơn lẻ ─────────────────────
      if (isRecurring) {
        await createRecurringPlan.mutateAsync({
          service_id: currentServiceId,
          title: title.trim(),
          description: description.trim(),
          photos: photos.length > 0 ? photos : undefined,
          address: jobAddress,
          frequency: recurringFreq,
          weekdays: recurringFreq === 'weekly' ? recurringWeekdays : undefined,
          month_days: recurringFreq === 'monthly' ? [recurringMonthDay] : undefined,
          time_start: timeSlot,
          duration_hours: clampDurationHours(duration),
          start_date: date,
          preferred_helper_id:
            offerToFavorite && params.favorite_helper_id ? params.favorite_helper_id : undefined,
        });
        resetForm();
        router.replace('/recurring-plans');
        return;
      }

      // Lịch đã qua validateSchedule() chung ở trên (cả nhánh recurring):
      // ngày hợp lệ, không quá khứ, trong khung 07–22, không vượt nửa đêm.
      const durHours = clampDurationHours(
        typeof duration === 'number' ? duration : parseFloat(String(duration)) || 2,
      );
      const durMinsTotal = Math.round(durHours * 60);
      const startDateTime = toVnDayjs(`${date} ${timeSlot}`);
      const endTime = formatTime(startDateTime.add(durMinsTotal, 'minute'));
      const cleanNum = targetPrice ? Number(String(targetPrice).replace(/[^0-9]/g, '')) : undefined;
      if (cleanNum !== undefined && cleanNum < 50000) {
        // B4: giá 0 cũng lỗi như ở step 0 — về step 0 + highlight ô giá thay
        // vì chỉ toast rồi kẹt ở bước xác nhận
        setFieldErrors({ targetPrice: t('booking_min_price_error') });
        Toast.show({ type: 'error', text1: t('booking_min_price_error') });
        setStep(0);
        return;
      }

      if (Array.isArray(currentCoords) && currentCoords[0] !== 0 && currentCoords[1] !== 0) {
        try {
          const nearbyRes = await apiClient.get('/helpers/nearby', {
            params: { lat: currentCoords[1], lng: currentCoords[0], radius: 20 },
          });
          const nearbyList = Array.isArray(nearbyRes.data?.data ?? nearbyRes.data)
            ? (nearbyRes.data?.data ?? nearbyRes.data)
            : [];
          const hasEligibleHelper = nearbyList.some((h: any) => {
            if (h?.status && h.status !== 'online') return false;
            const rawTier = h?.tier;
            const resolvedTier: 'standard' | 'plus' | 'premium' =
              rawTier === 'premium' || rawTier === 'plus' || rawTier === 'standard'
                ? rawTier
                : Number(h?.score ?? 0) >= 80
                  ? 'premium'
                  : Number(h?.score ?? 0) >= 60
                    ? 'plus'
                    : 'standard';
            return BOOKING_TIER_RANK[resolvedTier] >= BOOKING_TIER_RANK[requestedTier];
          });
          if (!hasEligibleHelper) {
            const matchedOpt = BOOKING_TIER_OPTIONS.find(opt => opt.key === requestedTier);
            const tierLabel =
              lang === 'en'
                ? (matchedOpt?.label_en ?? 'Standard')
                : (matchedOpt?.label ?? 'Thường');
            const proceed = await new Promise<boolean>(resolve => {
              Alert.alert(
                lang === 'en' ? 'Nearby helper availability' : 'Thông báo thợ gần bạn',
                lang === 'en'
                  ? `No ${tierLabel} helpers online nearby right now — post anyway or choose another tier?`
                  : `Hiện không có thợ ${tierLabel} đang online gần bạn — vẫn đăng hay chọn hạng khác?`,
                [
                  {
                    text: lang === 'en' ? 'Change tier' : 'Đổi hạng',
                    style: 'cancel',
                    onPress: () => resolve(false),
                  },
                  {
                    text: lang === 'en' ? 'Post anyway' : 'Vẫn đăng',
                    onPress: () => resolve(true),
                  },
                ],
              );
            });
            if (!proceed) return;
          }
        } catch {
          // Lỗi mạng tạm thời khi kiểm tra thợ gần bạn không chặn việc đăng đơn
        }
      }

      const submittedTitle = title.trim() || customServiceName.trim() || t('booking_default_title');
      const submittedTierLabel =
        BOOKING_TIER_OPTIONS.find(o => o.key === requestedTier)?.[
          lang === 'en' ? 'label_en' : 'label'
        ] || (lang === 'en' ? 'Standard' : 'Thường');

      const createdRes: any = await createJob.mutateAsync({
        service_id: currentServiceId === 'custom' ? undefined : currentServiceId,
        custom_service_name: customServiceName.trim() || undefined,
        target_price: cleanNum && cleanNum > 0 ? cleanNum : undefined,
        title: submittedTitle,
        description: description.trim(),
        photos: photos.length > 0 ? photos : undefined,
        address: jobAddress,
        preferred_date: date,
        preferred_time_start: timeSlot,
        preferred_time_end: endTime,
        unit_quantity: selectedServiceData?.slug === 'laundry' ? unitQuantity : undefined,
        is_flexible_time: false,
        requested_tier: requestedTier,
        private_offer_helper_id:
          offerToFavorite && params.favorite_helper_id ? params.favorite_helper_id : undefined,
        voucher_code: voucherPreview ? voucherCode : undefined,
      });
      const createdId =
        typeof createdRes?._id === 'string'
          ? createdRes._id
          : typeof createdRes?.id === 'string'
            ? createdRes.id
            : typeof createdRes?.data?._id === 'string'
              ? createdRes.data._id
              : undefined;
      resetForm();
      setCreatedJobInfo({
        id: createdId,
        title: submittedTitle,
        tierLabel: submittedTierLabel,
      });
    } catch (err: any) {
      const rawMsg = err?.response?.data?.message;
      const msgStr = Array.isArray(rawMsg) ? rawMsg[0] : rawMsg;

      // Hết phiên hoặc 401 Unauthorized: chuyển về đăng nhập, không toast chữ thô 'Unauthorized'
      if (
        err?.response?.status === 401 ||
        msgStr === 'Unauthorized' ||
        err?.name === 'SessionExpiredError'
      ) {
        Toast.show({
          type: 'error',
          text1: lang === 'en' ? 'Session expired' : 'Phiên đăng nhập đã hết hạn',
          text2:
            lang === 'en'
              ? 'Please log in again to continue'
              : 'Vui lòng đăng nhập lại để tiếp tục',
        });
        void useAuthStore
          .getState()
          .logout()
          .finally(() => {
            try {
              router.replace('/(auth)/login');
            } catch {}
          });
        return;
      }

      // P0-7: server vẫn có thể chặn (vd. profile chưa kịp load ở pre-check)
      // → đưa lối gửi lại mã thay vì toast lỗi trần. R11 (L10): nhận diện
      // theo mã lỗi EMAIL_NOT_VERIFIED, chuỗi message cũ chỉ là fallback.
      if (isEmailNotVerifiedError(err)) {
        promptVerifyBeforeBooking(
          (myProfile as { email?: string } | undefined)?.email ??
            (useAuthStore.getState().user as { email?: string } | null)?.email,
        );
        return;
      }
      const msg =
        mapAuthErrorMessage(msgStr, lang) ??
        (typeof msgStr === 'string' ? msgStr : t('booking_create_failed'));
      Toast.show({ type: 'error', text1: msg });
    }
  };

  const handleNextStep = () => {
    const nextErrors: Record<string, string> = {};
    if (step === 0) {
      if (!selectedService) {
        nextErrors.service = t('booking_select_service_error');
        setFieldErrors(nextErrors);
        scrollToField('service');
        return;
      }
      if (selectedService === 'custom') {
        if (!customServiceName.trim()) {
          nextErrors.customServiceName = t('booking_enter_service_name_error');
        }
        if (targetPrice) {
          const cleanP = Number(String(targetPrice).replace(/[^0-9]/g, ''));
          // B4: giá 0 cũng invalid (submit chặn < 50000) — đồng bộ 2 đầu
          if (cleanP < 50000) {
            nextErrors.targetPrice = t('booking_min_price_error');
          }
        }
        if (Object.keys(nextErrors).length > 0) {
          setFieldErrors(nextErrors);
          // G15: cuộn tới ô lỗi ĐẦU TIÊN theo thứ tự hiển thị — chỉ sai giá
          // thì cuộn tới ô targetPrice, không cuộn về ô tên dịch vụ nữa.
          scrollToField(nextErrors.customServiceName ? 'customServiceName' : 'targetPrice');
          return;
        }
      }
      if (selectedService === 'custom' && customServiceName.trim() && !title.trim()) {
        setTitle(customServiceName.trim());
      }
      setFieldErrors({});
      setStep(1);
    } else if (step === 1) {
      // M-26: Đồng bộ validate địa chỉ bước 1 với submit (quận HOẶC (phường VÀ thành phố))
      const hasFullAddress = address.full_address.trim().length > 0;
      const hasDistrictOrFallback =
        address.district.trim().length > 0 || Boolean(address.ward?.trim() && address.city?.trim());
      if (!hasFullAddress) {
        nextErrors.full_address = t('booking_address_validation_error');
      } else if (!hasDistrictOrFallback) {
        nextErrors.full_address =
          lang === 'en'
            ? 'Please provide district or (ward and city)'
            : 'Vui lòng điền quận/huyện hoặc (phường và thành phố)';
      }
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
        scrollToField('full_address');
        return;
      }
      setFieldErrors({});
      if (!coordsDerived || (address.coordinates[0] === 0 && address.coordinates[1] === 0)) {
        ensureResolvedCoordinates(address).catch(() => {});
      }
      if (selectedService === 'custom' && customServiceName.trim() && !title.trim()) {
        setTitle(customServiceName.trim());
      }
      setStep(2);
    } else if (step === 2) {
      // B2/B5/P1-28/P1-29: ngày invalid, quá khứ (grace 1 phút như sheet +
      // submit), ngoài khung 07–22, vượt nửa đêm — lỗi nào cũng cuộn tới ô giờ
      const scheduleError = validateSchedule();
      if (scheduleError) {
        nextErrors.timeSlot = t(scheduleError);
        setFieldErrors(nextErrors);
        scrollToField('timeSlot');
        return;
      }
      setFieldErrors({});
      if (selectedService === 'custom' && customServiceName.trim() && !title.trim()) {
        setTitle(customServiceName.trim());
      }
      setStepDir(1);
      setStep(3);
    } else if (step === 3) {
      if (!title.trim()) {
        nextErrors.title =
          lang === 'en' ? 'Please enter job title' : 'Vui lòng nhập tiêu đề công việc';
      }
      if (!description.trim()) {
        nextErrors.description =
          lang === 'en' ? 'Please describe job details' : 'Vui lòng nhập mô tả chi tiết công việc';
      }
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
        scrollToField(nextErrors.title ? 'title' : 'description');
        return;
      }
      setFieldErrors({});
      if (!selectedService) {
        Toast.show({
          type: 'info',
          text1: lang === 'en' ? 'Please choose a service' : 'Vui lòng chọn loại dịch vụ phù hợp',
        });
        setStepDir(-1);
        setStep(0);
        return;
      }
      if (!address.full_address.trim()) {
        Toast.show({
          type: 'info',
          text1:
            lang === 'en'
              ? 'Please enter service address & time'
              : 'Vui lòng chọn địa chỉ & thời gian thực hiện',
        });
        setStepDir(-1);
        setStep(1);
        return;
      }
      setStepDir(1);
      setStep(4);
    } else {
      handleSubmit();
    }
  };

  const handleBack = () => {
    if (step > 0) {
      setStepDir(-1);
      setStep(s => s - 1);
    } else {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(customer)/home');
      }
    }
  };

  const insets = useSafeAreaInsets();

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <ScreenHeader title={t('booking_screen_title')} onBack={handleBack} borderless />

      {/* Progress bar */}
      <View
        style={{
          backgroundColor: PALETTE.surface,
          paddingHorizontal: 16,
          paddingTop: 2,
          paddingBottom: 12,
          borderBottomWidth: 1,
          borderBottomColor: PALETTE.border,
        }}
      >
        <View style={{ flexDirection: 'row', gap: 6, marginBottom: 6 }}>
          {STEPS.map((_, i) => (
            <View
              key={i}
              style={{
                flex: 1,
                height: 4,
                borderRadius: RADII.pill,
                backgroundColor: i <= step ? PALETTE.brand : PALETTE.border,
              }}
            />
          ))}
        </View>
        <Text style={{ fontSize: fs(12), color: PALETTE.inkMuted, fontWeight: '600' }}>
          {t('booking_step_indicator', {
            step: step + 1,
            total: STEPS.length,
            name: t(STEP_KEYS[step]),
          })}
        </Text>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ padding: 16, paddingBottom: 240 }}
          keyboardShouldPersistTaps="handled"
        >
          <StepSlideView stepKey={step} direction={stepDir}>
            {/* ── STEP 0: Chọn dịch vụ ─────────────────────────────────── */}
            {step === 0 && (
              <View style={{ gap: 16 }}>
                {/* AI Assistant */}
                <Card
                  variant="accent"
                  style={{
                    gap: 12,
                    padding: 16,
                    borderColor: PALETTE.brandBorder,
                    borderWidth: 1,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: RADII.sm,
                        backgroundColor: PALETTE.surface,
                        borderWidth: 1,
                        borderColor: PALETTE.brandBorder,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Sparkles size={18} color={PALETTE.brand} strokeWidth={ICON_STROKE} />
                    </View>
                    <Text
                      style={{ color: PALETTE.brandDeep, fontWeight: '800', fontSize: fs(15.5) }}
                    >
                      {t('booking_ai_desc_title')}
                    </Text>
                  </View>
                  <TextInput
                    style={{
                      backgroundColor: PALETTE.surface,
                      borderWidth: 1,
                      borderColor: PALETTE.brandBorder,
                      borderRadius: RADII.md,
                      padding: 12,
                      color: PALETTE.ink,
                      fontSize: fs(14),
                      minHeight: 78,
                      textAlignVertical: 'top',
                    }}
                    placeholder=""
                    placeholderTextColor={PALETTE.inkSubtle}
                    value={aiInput}
                    onChangeText={setAiInput}
                    multiline
                  />
                  <Button
                    title={t('booking_ai_analyze_btn')}
                    loading={analyzeAI.isPending}
                    onPress={handleAiAnalyze}
                    size="sm"
                  />
                  {aiSuggestion && (
                    <View
                      style={{
                        gap: 8,
                        backgroundColor: PALETTE.surface,
                        padding: 14,
                        borderRadius: RADII.md,
                        borderWidth: 1,
                        borderColor: PALETTE.brandBorder,
                        borderLeftWidth: 4,
                        borderLeftColor: PALETTE.brand,
                        marginTop: 2,
                      }}
                    >
                      {aiSuggestion.note && (
                        <Text
                          style={{
                            color: PALETTE.warningText,
                            fontSize: fs(12),
                            fontWeight: '600',
                          }}
                        >
                          {aiSuggestion.note}
                        </Text>
                      )}
                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Check size={15} color={PALETTE.brand} strokeWidth={2.2} />
                          <Text
                            style={{
                              color: PALETTE.brandDeep,
                              fontWeight: '800',
                              fontSize: fs(14),
                            }}
                          >
                            {aiSuggestion.service_name || t('booking_ai_done')}
                          </Text>
                        </View>
                        {aiSuggestion.estimated_duration_hours && (
                          <Text
                            style={{
                              color: PALETTE.inkMuted,
                              fontSize: fs(12),
                              fontWeight: '600',
                              ...TABULAR_NUMS,
                            }}
                          >
                            {t('booking_ai_est_duration', {
                              hours: aiSuggestion.estimated_duration_hours,
                            })}
                          </Text>
                        )}
                      </View>

                      {aiSuggestion.tasks && aiSuggestion.tasks.length > 0 && (
                        <View style={{ gap: 3 }}>
                          <Text
                            style={{
                              color: PALETTE.inkMuted,
                              fontSize: fs(11.5),
                              fontWeight: '700',
                            }}
                          >
                            {t('booking_ai_tasks_needed')}
                          </Text>
                          {aiSuggestion.tasks.map((t, i) => (
                            <Text
                              key={i}
                              style={{ color: PALETTE.inkSecondary, fontSize: fs(12.5) }}
                            >
                              • {t}
                            </Text>
                          ))}
                        </View>
                      )}

                      {aiSuggestion.price_min && (
                        <Text
                          style={{
                            color: PALETTE.brand,
                            fontWeight: '800',
                            fontSize: fs(14),
                            marginTop: 2,
                            ...TABULAR_NUMS,
                          }}
                        >
                          {t('booking_ai_est_price')} {formatCurrency(aiSuggestion.price_min, lang)}
                          ₫ – {formatCurrency(aiSuggestion.price_max ?? 0, lang)}₫
                        </Text>
                      )}

                      {aiSuggestion.notes && (
                        <Text
                          style={{
                            color: PALETTE.inkMuted,
                            fontSize: fs(11.5),
                            fontStyle: 'italic',
                          }}
                        >
                          {aiSuggestion.notes}
                        </Text>
                      )}

                      <Button
                        size="sm"
                        title={t('booking_use_suggestion')}
                        onPress={() => {
                          if (!selectedService) {
                            setSelectedService(svcList[0]._id);
                          }
                          clearFieldError('service');
                          setStep(1);
                        }}
                        style={{ marginTop: 4 }}
                      />
                    </View>
                  )}
                </Card>

                <Text style={{ fontSize: fs(16), fontWeight: '800', color: PALETTE.ink }}>
                  {t('booking_or_choose_below')}
                </Text>

                <View
                  style={{ gap: 10 }}
                  ref={el => {
                    fieldRefs.current.service = el;
                  }}
                >
                  {isLoadingServices ? (
                    // B28: skeleton hàng dịch vụ giữ khung thay spinner trắng
                    <View style={{ gap: 10 }}>
                      {[1, 2, 3].map(i => (
                        <Skeleton key={i} width="100%" height={76} radius={16} />
                      ))}
                      <Text
                        style={{
                          fontSize: fs(13),
                          color: PALETTE.inkMuted,
                          fontWeight: '600',
                          textAlign: 'center',
                        }}
                      >
                        {t('booking_loading_services')}
                      </Text>
                    </View>
                  ) : isErrorServices || svcList.length === 0 ? (
                    <View
                      style={{
                        padding: 24,
                        backgroundColor: PALETTE.errorBg,
                        borderRadius: RADII.lg,
                        borderWidth: 1,
                        borderColor: PALETTE.errorBorder,
                        alignItems: 'center',
                        gap: 12,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: fs(14),
                          color: PALETTE.errorText,
                          fontWeight: '700',
                          textAlign: 'center',
                        }}
                      >
                        {t('booking_services_load_error')}
                      </Text>
                      <Button
                        variant="danger"
                        size="sm"
                        fullWidth={false}
                        onPress={() => refetchServices()}
                        title={t('booking_services_reload')}
                      />
                    </View>
                  ) : (
                    svcList.map(svc => {
                      const tile = getServiceTileColors(svc.slug);
                      const isSelected = selectedService === svc._id;
                      return (
                        <TouchableOpacity
                          key={svc._id}
                          activeOpacity={0.85}
                          onPress={() => {
                            setSelectedService(svc._id);
                            clearFieldError('service');
                            const prefill = buildServicePrefill({
                              slug: svc.slug,
                              name: tService(svc) || svc.name,
                              apiDescription: svc.description,
                              lang,
                            });
                            if (!title.trim()) setTitle(prefill.title);
                            if (!description.trim()) setDescription(prefill.description);
                            setStepDir(1);
                            setStep(1);
                          }}
                          style={{
                            borderWidth: isSelected ? 2 : 0.5,
                            borderColor: isSelected ? PALETTE.brand : 'rgba(15, 23, 42, 0.05)',
                            borderRadius: RADII.lg,
                            padding: 15,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 14,
                            backgroundColor: isSelected ? PALETTE.brandTint : PALETTE.surface,
                            ...SHADOWS.card,
                          }}
                        >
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
                            {renderServiceIcon(svc.slug, 24, tile.accent)}
                          </View>
                          <View style={{ flex: 1, minWidth: 0, paddingRight: 10 }}>
                            <Text
                              style={{ fontWeight: '800', fontSize: fs(15.5), color: PALETTE.ink }}
                            >
                              {tService(svc)}
                            </Text>
                            {svc.description && (
                              <Text
                                style={{
                                  fontSize: fs(13),
                                  color: PALETTE.inkSecondary,
                                  marginTop: 3,
                                  lineHeight: 19,
                                }}
                              >
                                {tServiceDesc(svc)}
                              </Text>
                            )}
                            {svc.pricing_model === 'fixed' && svc.fixed_price ? (
                              <Text
                                style={{
                                  fontSize: fs(14.5),
                                  color: PALETTE.brandDeep,
                                  marginTop: 6,
                                  fontWeight: '800',
                                  ...TABULAR_NUMS,
                                }}
                              >
                                {t('booking_fixed_price')} {formatCurrency(svc.fixed_price, lang)}₫
                                — {t('booking_fixed_price_sub')}
                              </Text>
                            ) : svc.base_price_min ? (
                              <Text
                                style={{
                                  fontSize: fs(14.5),
                                  color: PALETTE.brandDeep,
                                  marginTop: 6,
                                  fontWeight: '800',
                                  ...TABULAR_NUMS,
                                }}
                              >
                                {lang === 'en'
                                  ? `From ${formatCurrency(svc.base_price_min, 'en')}₫`
                                  : `Từ ${formatCurrency(svc.base_price_min, 'vi')}₫`}
                              </Text>
                            ) : null}
                          </View>
                          {selectedService === svc._id ? (
                            <View
                              style={{
                                width: 24,
                                height: 24,
                                borderRadius: RADII.pill,
                                backgroundColor: PALETTE.brand,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Check size={15} color="#fff" strokeWidth={2.5} />
                            </View>
                          ) : (
                            <ChevronRight size={18} color={PALETTE.inkSubtle} strokeWidth={2} />
                          )}
                        </TouchableOpacity>
                      );
                    })
                  )}

                  {/* 12th Service: Dịch vụ khác — tự ghi việc, tự set giá */}
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => {
                      setSelectedService('custom');
                      clearFieldError('service');
                    }}
                    style={{
                      padding: 15,
                      borderRadius: RADII.lg,
                      borderWidth: selectedService === 'custom' ? 2 : 1.5,
                      borderStyle: selectedService === 'custom' ? 'solid' : 'dashed',
                      borderColor:
                        selectedService === 'custom' ? PALETTE.brand : PALETTE.brandVivid,
                      backgroundColor:
                        selectedService === 'custom' ? PALETTE.brandSoft : PALETTE.surfaceWarm,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 14,
                    }}
                  >
                    <View
                      style={{
                        width: 46,
                        height: 46,
                        borderRadius: RADII.md,
                        backgroundColor: PALETTE.brandTint,
                        borderWidth: 1,
                        borderColor: PALETTE.brandBorder,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Lightbulb size={22} color={PALETTE.brand} strokeWidth={ICON_STROKE} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          flexWrap: 'wrap',
                        }}
                      >
                        <Text style={{ fontWeight: '800', fontSize: fs(15), color: PALETTE.ink }}>
                          {t('booking_other_service_title')}
                        </Text>
                        <Badge tone="brand" size="sm" label={t('booking_new_badge')} />
                      </View>
                      <Text
                        style={{
                          fontSize: fs(12.5),
                          color: PALETTE.inkSecondary,
                          marginTop: 3,
                          lineHeight: 17,
                        }}
                      >
                        {t('booking_other_service_desc')}
                      </Text>
                      <Text
                        style={{
                          fontSize: fs(12.5),
                          color: PALETTE.brand,
                          marginTop: 5,
                          fontWeight: '700',
                        }}
                      >
                        {t('booking_other_service_sub')}
                      </Text>
                    </View>
                    {selectedService === 'custom' && (
                      <View
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: RADII.pill,
                          backgroundColor: PALETTE.brand,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Check size={15} color="#fff" strokeWidth={2.5} />
                      </View>
                    )}
                  </TouchableOpacity>

                  {selectedService === 'custom' && (
                    <View
                      ref={el => {
                        fieldRefs.current.customServiceName = el;
                      }}
                      style={{
                        backgroundColor: tc.surface,
                        borderRadius: 14,
                        padding: 16,
                        borderWidth: 1.5,
                        borderColor: COLORS.primary,
                        gap: 12,
                        marginTop: 4,
                      }}
                    >
                      <Input
                        label={t('booking_other_service_name_label')}
                        placeholder=""
                        value={customServiceName}
                        error={fieldErrors.customServiceName}
                        onChangeText={v => {
                          setCustomServiceName(v);
                          clearFieldError('customServiceName');
                          if (!title.trim() || title === customServiceName) {
                            setTitle(v);
                          }
                        }}
                      />
                      {/* G15: ô giá có ref riêng để scrollToField('targetPrice')
                        đo đúng vị trí ô giá thay vì đầu hộp dịch vụ khác. */}
                      <View
                        ref={el => {
                          fieldRefs.current.targetPrice = el;
                        }}
                      >
                        <Input
                          label={t('booking_other_service_price_label')}
                          placeholder=""
                          value={targetPrice}
                          error={fieldErrors.targetPrice}
                          onChangeText={v => {
                            setTargetPrice(v.replace(/[^0-9]/g, ''));
                            clearFieldError('targetPrice');
                          }}
                          keyboardType="numeric"
                        />
                      </View>
                    </View>
                  )}
                  {fieldErrors.service && (
                    <Text style={{ fontSize: fs(12), color: COLORS.error }}>
                      {fieldErrors.service}
                    </Text>
                  )}
                </View>
              </View>
            )}

            {/* ── STEP 1: Địa chỉ ──────────────────────────────────────── */}
            {step === 1 && (
              <View style={{ gap: 14 }}>
                <Text style={{ fontSize: fs(20), fontWeight: '800', color: tc.text }}>
                  {t('booking_step_address_title')}
                </Text>

                {/* Nút GPS Goong Maps */}
                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={isLocating}
                  onPress={handleGetLiveLocation}
                  style={{
                    borderWidth: 2,
                    borderColor: COLORS.primary,
                    borderRadius: 14,
                    padding: 14,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    backgroundColor: COLORS.primaryLight,
                  }}
                >
                  {isLocating ? (
                    <ActivityIndicator size="small" color={PALETTE.brandDeep} />
                  ) : (
                    <Navigation size={18} color={PALETTE.brandDeep} />
                  )}
                  <Text style={{ color: PALETTE.brandDeep, fontWeight: '800', fontSize: fs(14) }}>
                    {isLocating ? t('booking_locating_gps') : t('booking_get_gps')}
                  </Text>
                </TouchableOpacity>

                {/* Ô Tìm kiếm địa điểm Goong Maps */}
                <View style={{ gap: 6, position: 'relative', zIndex: 10 }}>
                  <Text style={{ fontSize: fs(13), fontWeight: '700', color: tc.textSecondary }}>
                    {t('booking_search_map_title')}
                  </Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      borderWidth: 1.5,
                      borderColor: tc.border,
                      borderRadius: 14,
                      paddingHorizontal: 14,
                      backgroundColor: tc.surface,
                      gap: 10,
                    }}
                  >
                    <Search size={18} color={COLORS.gray[400]} />
                    <TextInput
                      style={{
                        flex: 1,
                        paddingVertical: 12,
                        fontSize: fs(14),
                        color: tc.text,
                      }}
                      placeholder={t('booking_search_address_placeholder')}
                      value={searchQuery}
                      onChangeText={handleSearchAddress}
                      placeholderTextColor={COLORS.gray[400]}
                    />
                    {isSearching && <ActivityIndicator size="small" color={COLORS.primary} />}
                  </View>

                  {searchResults.length > 0 && (
                    <Card
                      style={{
                        padding: 6,
                        gap: 0,
                        marginTop: 4,
                        maxHeight: 200,
                        borderColor: COLORS.primaryLight,
                        borderWidth: 1.5,
                      }}
                    >
                      <ScrollView nestedScrollEnabled style={{ maxHeight: 180 }}>
                        {searchResults.map((place, idx) => (
                          <TouchableOpacity
                            key={place.place_id || idx}
                            onPress={() => handleSelectOsmPlace(place)}
                            style={{
                              padding: 10,
                              borderBottomWidth: idx < searchResults.length - 1 ? 1 : 0,
                              borderBottomColor: tc.border,
                              flexDirection: 'row',
                              alignItems: 'flex-start',
                              gap: 8,
                            }}
                          >
                            <MapPin size={16} color={COLORS.primary} style={{ marginTop: 2 }} />
                            <Text
                              style={{
                                fontSize: fs(13),
                                color: tc.text,
                                flex: 1,
                                lineHeight: 18,
                              }}
                            >
                              {place.display_name}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </Card>
                  )}

                  {!isSearching &&
                    hasSearched &&
                    searchResults.length === 0 &&
                    searchQuery.trim().length >= 2 && (
                      <View
                        style={{
                          padding: 10,
                          marginTop: 4,
                          backgroundColor: tc.background,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: tc.border,
                        }}
                      >
                        <Text style={{ fontSize: fs(13), color: tc.textMuted, lineHeight: 18 }}>
                          {t('booking_no_location_found')}
                        </Text>
                      </View>
                    )}
                </View>

                <View
                  ref={el => {
                    fieldRefs.current.full_address = el;
                  }}
                >
                  <Input
                    label={t('booking_detail_address_label')}
                    placeholder=""
                    value={address.full_address}
                    error={fieldErrors.full_address}
                    onChangeText={v => {
                      setAddress(a => ({ ...a, full_address: v }));
                      setCoordsDerived(false);
                      clearFieldError('full_address');
                    }}
                    leftIcon={<MapPin size={16} color={COLORS.gray[400]} />}
                  />
                </View>
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <View style={{ flex: 1 }}>
                    <Input
                      label={t('booking_ward_label')}
                      placeholder=""
                      value={address.ward}
                      onChangeText={v => {
                        setAddress(a => ({ ...a, ward: v }));
                        setCoordsDerived(false);
                      }}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Input
                      label={t('booking_district_label')}
                      placeholder=""
                      value={address.district}
                      onChangeText={v => {
                        setAddress(a => ({ ...a, district: v }));
                        setCoordsDerived(false);
                      }}
                    />
                  </View>
                </View>
                <Input
                  label={t('booking_city_label')}
                  placeholder=""
                  value={address.city}
                  onChangeText={v => {
                    setAddress(a => ({ ...a, city: v }));
                    setCoordsDerived(false);
                  }}
                />
                <Input
                  label={t('booking_address_notes_guide')}
                  placeholder=""
                  value={address.notes}
                  onChangeText={v => setAddress(a => ({ ...a, notes: v }))}
                />
              </View>
            )}

            {/* ── STEP 2: Lịch hẹn ─────────────────────────────────────── */}
            {step === 2 && (
              <View style={{ gap: 20 }}>
                <Text style={{ fontSize: fs(20), fontWeight: '800', color: tc.text }}>
                  {t('booking_step_schedule_title')}
                </Text>

                {/* 1. Lịch làm việc: Ngày & Giờ (Trigger mở Bottom Sheet Item 1) */}
                <View
                  style={{ gap: 10 }}
                  ref={el => {
                    fieldRefs.current.timeSlot = el;
                  }}
                >
                  <Text style={{ fontSize: fs(14), fontWeight: '700', color: tc.text }}>
                    {t('booking_start_time_title')}
                  </Text>

                  {/* Ngày làm việc trigger card - Chuẩn Demo */}
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => {
                      setBottomSheetInitialTab('date');
                      setDateTimePickerOpen(true);
                    }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingVertical: 12,
                      paddingHorizontal: 14,
                      borderRadius: 14,
                      backgroundColor: '#F0FDF4',
                      borderWidth: 1.5,
                      borderColor: '#16A34A',
                    }}
                  >
                    <Calendar size={18} color="#16A34A" />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{ fontSize: fs(15), fontWeight: '700', color: tc.text }}
                        numberOfLines={1}
                      >
                        {formatDateWithWeekday(date, lang)}
                      </Text>
                      <Text
                        style={{
                          fontSize: fs(11),
                          color: '#64748B',
                          fontWeight: '500',
                          marginTop: 1,
                        }}
                      >
                        {t('booking_tap_to_open_calendar')}
                      </Text>
                    </View>
                    <ChevronRight size={18} color="#16A34A" />
                  </TouchableOpacity>

                  {/* Day suggestion chips: Hôm nay / Ngày mai / Thứ 7 / Chủ nhật */}
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {[
                      { key: 'today', labelKey: 'chip_today' },
                      { key: 'tomorrow', labelKey: 'chip_tomorrow' },
                      { key: 'sat', labelKey: 'chip_saturday' },
                      { key: 'sun', labelKey: 'chip_sunday' },
                    ].map(c => {
                      const isSel = dateChip === c.key;
                      return (
                        <ScalePressable
                          key={c.key}
                          onPress={() => {
                            setDateChip(c.key as any);
                            clearFieldError('timeSlot');
                            const now = vnNow();
                            if (c.key === 'today') {
                              const todayStr = vnDateKey();
                              setDate(todayStr);
                              const [th, tm] = timeSlot.split(':').map(Number);
                              const nowVn = getNowVietnam();
                              if (th * 60 + tm <= nowVn.totalMinutes) {
                                // B6: sau 22:00 không còn slot tương lai hôm nay —
                                // dời sang ngày mai thay vì gán '22:00' đã qua
                                if (hasFutureTimeSlot(todayStr)) {
                                  setTimeSlot(getDefaultFutureTimeSlot(todayStr));
                                } else {
                                  setDate(vnDateKey(1));
                                  setDateChip('tomorrow');
                                  setTimeSlot('09:00');
                                }
                              }
                            } else if (c.key === 'tomorrow') setDate(vnDateKey(1));
                            else if (c.key === 'sat') {
                              const nextSat =
                                now.day() <= 6 ? now.day(6) : now.add(1, 'week').day(6);
                              setDate(formatDateKey(nextSat));
                            } else if (c.key === 'sun') {
                              const nextSun = now.day() === 0 ? now : now.day(7);
                              setDate(formatDateKey(nextSun));
                            }
                          }}
                          style={{
                            flex: 1,
                            paddingVertical: 7,
                            borderRadius: 8,
                            backgroundColor: isSel ? '#DCFCE7' : '#FFFFFF',
                            borderWidth: 1.5,
                            borderColor: isSel ? '#16A34A' : '#E2E8F0',
                            alignItems: 'center',
                          }}
                        >
                          <Text
                            style={{
                              fontSize: fs(11.5),
                              fontWeight: '700',
                              color: isSel ? '#047857' : COLORS.gray[700],
                            }}
                          >
                            {t(c.labelKey)}
                          </Text>
                        </ScalePressable>
                      );
                    })}
                  </View>

                  {/* Giờ bắt đầu — Dropdown Type 12 */}
                  <TimeDropdownPicker
                    value={timeSlot}
                    onChange={v => {
                      setTimeSlot(v);
                      clearFieldError('timeSlot');
                    }}
                    selectedDate={date}
                    label={t('booking_time_label')}
                    showChips={true}
                  />
                  {fieldErrors.timeSlot && (
                    <Text style={{ fontSize: fs(12), color: COLORS.error }}>
                      {fieldErrors.timeSlot}
                    </Text>
                  )}

                  {/* Thời lượng ước tính — Dropdown Type 12 */}
                  <DurationDropdownPicker
                    valueMinutes={Math.round(duration * 60)}
                    onChangeMinutes={mins => {
                      setDuration(mins / 60);
                    }}
                  />

                  {selectedServiceData?.slug === 'laundry' && (
                    <View
                      style={{
                        backgroundColor: tc.surface,
                        borderRadius: 14,
                        borderWidth: 1,
                        borderColor: tc.border,
                        padding: 14,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: fs(14), fontWeight: '700', color: tc.text }}>
                          {lang === 'en' ? 'Laundry weight (kg)' : 'Khối lượng giặt (kg)'}
                        </Text>
                        <Text style={{ fontSize: fs(12), color: tc.textMuted, marginTop: 2 }}>
                          {lang === 'en' ? 'Min 1 kg · Max 50 kg' : 'Từ 1 kg đến 50 kg'}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <TouchableOpacity
                          testID="laundry-kg-minus"
                          disabled={unitQuantity <= 1}
                          onPress={() => setUnitQuantity(q => Math.max(1, q - 1))}
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: tc.border,
                            backgroundColor: unitQuantity <= 1 ? tc.subtle : tc.surface,
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: unitQuantity <= 1 ? 0.5 : 1,
                          }}
                        >
                          <Text style={{ fontSize: fs(18), fontWeight: '700', color: tc.text }}>
                            −
                          </Text>
                        </TouchableOpacity>
                        <Text
                          testID="laundry-kg-value"
                          style={{
                            minWidth: 52,
                            textAlign: 'center',
                            fontSize: fs(15),
                            fontWeight: '800',
                            color: tc.text,
                          }}
                        >
                          {unitQuantity} kg
                        </Text>
                        <TouchableOpacity
                          testID="laundry-kg-plus"
                          disabled={unitQuantity >= 50}
                          onPress={() => setUnitQuantity(q => Math.min(50, q + 1))}
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: COLORS.primary,
                            backgroundColor: unitQuantity >= 50 ? tc.subtle : COLORS.primaryLight,
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: unitQuantity >= 50 ? 0.5 : 1,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: fs(18),
                              fontWeight: '700',
                              color: COLORS.primaryDark,
                            }}
                          >
                            +
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}

                  {/* Lịch dự kiến — Tóm tắt */}
                  <ScheduledTimePreview
                    startDate={date}
                    startTime={timeSlot}
                    durationMinutes={Math.round(duration * 60)}
                    price={
                      targetPrice ? Number(String(targetPrice).replace(/[^0-9]/g, '')) : undefined
                    }
                  />
                </View>
              </View>
            )}

            {/* ── STEP 3: Mô tả & Ảnh hiện trạng ───────────────────────── */}
            {step === 3 && (
              <View style={{ gap: 16 }}>
                <Text style={{ fontSize: fs(20), fontWeight: '800', color: tc.text }}>
                  {t('booking_step_details_title')}
                </Text>

                {/* Banner thông báo khi đã có ảnh sự cố được đính kèm */}
                {photos.length > 0 && !photoAnalysis && (
                  <View
                    style={{
                      backgroundColor: '#F0FDF4',
                      borderColor: '#86EFAC',
                      borderWidth: 1.5,
                      borderRadius: 14,
                      padding: 12,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <Sparkles size={20} color="#16A34A" />
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: fs(13), fontWeight: '800', color: '#166534' }}>
                        {t('booking_photos_attached', { count: photos.length })}
                      </Text>
                      <Text style={{ fontSize: fs(12), color: '#15803D', marginTop: 2 }}>
                        {t('booking_photos_attached_hint')}
                      </Text>
                    </View>
                  </View>
                )}

                <View
                  ref={el => {
                    fieldRefs.current.title = el;
                  }}
                >
                  <Input
                    label={t('booking_title_label')}
                    placeholder=""
                    value={title}
                    error={fieldErrors.title}
                    onChangeText={v => {
                      setTitle(v);
                      clearFieldError('title');
                    }}
                  />
                </View>

                <View
                  style={{ gap: 6 }}
                  ref={el => {
                    fieldRefs.current.description = el;
                  }}
                >
                  <Text style={{ fontSize: fs(14), fontWeight: '700', color: tc.textSecondary }}>
                    {t('booking_description_label')}
                  </Text>
                  <TextInput
                    style={{
                      borderWidth: 1.5,
                      borderColor: fieldErrors.description ? COLORS.error : COLORS.gray[200],
                      borderRadius: 14,
                      padding: 14,
                      fontSize: fs(15),
                      color: tc.text,
                      backgroundColor: tc.background,
                      minHeight: 120,
                      textAlignVertical: 'top',
                    }}
                    placeholder=""
                    value={description}
                    onChangeText={v => {
                      setDescription(v);
                      clearFieldError('description');
                    }}
                    multiline
                    placeholderTextColor={COLORS.gray[400]}
                  />
                  {fieldErrors.description && (
                    <Text style={{ fontSize: fs(12), color: COLORS.error, marginTop: -2 }}>
                      {fieldErrors.description}
                    </Text>
                  )}
                </View>

                {/* Đính kèm ảnh hiện trạng */}
                <View style={{ gap: 10 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ fontSize: fs(14), fontWeight: '700', color: tc.textSecondary }}>
                      {t('booking_photos_label', { count: photos.length })}
                    </Text>
                    <Text style={{ fontSize: fs(12), color: tc.textMuted }}>
                      {t('booking_optional')}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={handleTakeJobPhoto}
                      style={{
                        flex: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        backgroundColor: COLORS.primaryLight,
                        borderWidth: 1.5,
                        borderColor: COLORS.primary,
                        borderRadius: 14,
                        paddingVertical: 11,
                      }}
                    >
                      <Camera size={18} color={COLORS.primary} />
                      <Text style={{ fontWeight: '700', fontSize: fs(13), color: COLORS.primary }}>
                        {t('booking_take_photo')}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={handlePickJobPhoto}
                      style={{
                        flex: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        backgroundColor: tc.subtle,
                        borderRadius: 14,
                        paddingVertical: 11,
                      }}
                    >
                      <ImagePlus size={18} color={COLORS.gray[700]} />
                      <Text style={{ fontWeight: '700', fontSize: fs(13), color: tc.text }}>
                        {t('booking_pick_gallery')}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {photos.length > 0 && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                      {photos.map((uri, idx) => (
                        <View
                          key={`job-photo-${idx}`}
                          style={{
                            width: '30%',
                            aspectRatio: 1,
                            borderRadius: 14,
                            overflow: 'hidden',
                            position: 'relative',
                            borderWidth: 1,
                            borderColor: tc.border,
                          }}
                        >
                          <Image
                            source={{ uri }}
                            style={{ width: '100%', height: '100%' }}
                            resizeMode="cover"
                          />
                          <TouchableOpacity
                            onPress={() => setPhotos(prev => prev.filter((_, i) => i !== idx))}
                            style={{
                              position: 'absolute',
                              top: 4,
                              right: 4,
                              backgroundColor: 'rgba(0,0,0,0.65)',
                              width: 24,
                              height: 24,
                              borderRadius: 14,
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Trash2 size={13} color="#FFF" />
                          </TouchableOpacity>
                        </View>
                      ))}
                    </View>
                  )}
                </View>

                {/* Feature 17: Phân tích ảnh sự cố bằng AI */}
                <ScalePressable
                  onPress={handleAnalyzeIssuePhoto}
                  disabled={analyzeIssuePhoto.isPending || isAnalyzingPhoto}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    backgroundColor: COLORS.primary,
                    borderRadius: 14,
                    padding: 14,
                    opacity: analyzeIssuePhoto.isPending || isAnalyzingPhoto ? 0.7 : 1,
                    shadowColor: COLORS.primary,
                    shadowOffset: { width: 0, height: 4 },
                    shadowOpacity: 0.25,
                    shadowRadius: 8,
                    elevation: 3,
                  }}
                >
                  <Sparkles size={20} color="#fff" />
                  <Text style={{ color: '#fff', fontWeight: '800', fontSize: fs(15), flex: 1 }}>
                    {analyzeIssuePhoto.isPending || isAnalyzingPhoto
                      ? t('booking_ai_analyzing_photo')
                      : t('booking_ai_analyze_photo')}
                  </Text>
                  {analyzeIssuePhoto.isPending || isAnalyzingPhoto ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <ChevronRight size={18} color="rgba(255,255,255,0.7)" />
                  )}
                </ScalePressable>

                {photoAnalysis?.available && (
                  <Card style={{ backgroundColor: COLORS.primaryLight, gap: 6 }}>
                    <Text style={{ fontSize: fs(13), fontWeight: '700', color: COLORS.primary }}>
                      {t('booking_ai_detected_title')}
                    </Text>
                    <Text style={{ fontSize: fs(15), fontWeight: '700', color: tc.text }}>
                      {t('booking_ai_issue_label')} {photoAnalysis.detected_issue ?? '—'}
                    </Text>
                    {photoAnalysis.price_min != null && photoAnalysis.price_max != null && (
                      <Text style={{ fontSize: fs(13), color: tc.textSecondary }}>
                        {t('booking_ai_price_range')}{' '}
                        {formatCurrency(photoAnalysis.price_min, lang)}₫ –{' '}
                        {formatCurrency(photoAnalysis.price_max, lang)}₫
                        {photoAnalysis.confidence != null
                          ? ` · ${t('booking_ai_confidence')} ${Math.round(photoAnalysis.confidence * 100)}%`
                          : ''}
                      </Text>
                    )}
                    <Text style={{ fontSize: fs(12), color: tc.textMuted }}>
                      {t('booking_ai_desc_hint')}
                    </Text>
                  </Card>
                )}

                {/* AI Price estimate */}
                {description.length > 20 && (
                  <ScalePressable
                    onPress={handleEstimatePrice}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      backgroundColor: '#0F766E',
                      borderRadius: 14,
                      padding: 14,
                    }}
                  >
                    <Sparkles size={18} color="#5EEAD4" />
                    <Text style={{ color: '#fff', fontWeight: '700', flex: 1 }}>
                      {estimatePrice.isPending
                        ? t('booking_ai_estimating')
                        : t('booking_ai_estimate_market')}
                    </Text>
                    {!estimatePrice.isPending && (
                      <ChevronRight size={16} color="rgba(255,255,255,0.7)" />
                    )}
                  </ScalePressable>
                )}

                {priceEstimate && (
                  <Card style={{ backgroundColor: COLORS.primaryLight, gap: 6 }}>
                    <Text style={{ fontSize: fs(13), fontWeight: '700', color: COLORS.primary }}>
                      {t('booking_ai_estimate_title')}
                    </Text>
                    <Text style={{ fontSize: fs(22), fontWeight: '800', color: tc.text }}>
                      {formatCurrency(priceEstimate.price_min, lang)}₫ –{' '}
                      {formatCurrency(priceEstimate.price_max, lang)}₫
                    </Text>
                    <Text style={{ fontSize: fs(12), color: tc.textMuted }}>
                      {t('booking_ai_market_note')}
                    </Text>
                  </Card>
                )}
              </View>
            )}

            {/* ── STEP 4: Xác nhận ─────────────────────────────────────── */}
            {step === 4 && (
              <View style={{ gap: 16 }}>
                <Text style={{ fontSize: fs(20), fontWeight: '800', color: tc.text }}>
                  {t('booking_confirm_title')}
                </Text>

                <Card style={{ gap: 14 }}>
                  <Row
                    icon={<Briefcase size={16} color={COLORS.primary} />}
                    label={t('common_service')}
                    value={
                      selectedService === 'custom' || !selectedServiceData
                        ? customServiceName.trim() || t('svc_custom')
                        : tService(selectedServiceData) || customServiceName.trim() || '—'
                    }
                  />
                  <Row
                    icon={<MapPin size={16} color={COLORS.primary} />}
                    label={t('booking_step_address')}
                    value={
                      [address.full_address, address.ward, address.district, address.city]
                        .filter(Boolean)
                        .join(', ') || t('booking_address_unknown')
                    }
                  />
                  {address.notes ? (
                    <Row
                      icon={<FileText size={16} color={COLORS.primary} />}
                      label={t('booking_address_notes_label')}
                      value={address.notes}
                    />
                  ) : null}
                  <Row
                    icon={<Calendar size={16} color={COLORS.primary} />}
                    label={t('booking_date_label')}
                    value={formatDateWithWeekday(date, lang)}
                  />
                  <Row
                    icon={<Clock size={16} color={COLORS.primary} />}
                    label={t('booking_time_label')}
                    value={`${timeSlot} • ${formatDurationVi(Math.round(duration * 60), lang)}`}
                  />
                  {photos.length > 0 && (
                    <Row
                      icon={<Camera size={16} color={COLORS.primary} />}
                      label={t('booking_attached_photos_label')}
                      value={`${photos.length} ${t('common_photos')}`}
                    />
                  )}
                  <View style={{ height: 1, backgroundColor: tc.subtle }} />
                  <Text style={{ fontWeight: '800', fontSize: fs(16), color: tc.text }}>
                    {title}
                  </Text>
                  <Text style={{ color: tc.textSecondary, fontSize: fs(14), lineHeight: 20 }}>
                    {description}
                  </Text>
                </Card>

                {/* ── Giá cam kết (Feature 7) ─────────────────────────────── */}
                {isFixedPriceService && (
                  <Card
                    style={{
                      backgroundColor: '#ECFDF5',
                      borderColor: '#A7F3D0',
                      borderWidth: 1.5,
                      gap: 6,
                    }}
                  >
                    <Text style={{ fontWeight: '800', fontSize: fs(16), color: '#065F46' }}>
                      {t('booking_fixed_price')}{' '}
                      {formatCurrency(selectedServiceData?.fixed_price ?? 0, lang)}₫
                    </Text>
                    <Text style={{ fontSize: fs(13), color: tc.textSecondary, lineHeight: 19 }}>
                      {t('booking_fixed_price_desc')}
                    </Text>
                  </Card>
                )}

                <Card
                  style={{
                    backgroundColor: '#FFF7ED',
                    flexDirection: 'row',
                    gap: 10,
                    alignItems: 'flex-start',
                  }}
                >
                  <Lightbulb size={20} color="#EA580C" style={{ marginTop: 2 }} />
                  <Text
                    style={{ flex: 1, fontSize: fs(13), color: tc.textSecondary, lineHeight: 18 }}
                  >
                    {isFixedPriceService
                      ? t('booking_quote_tip_fixed')
                      : t('booking_quote_tip_regular')}
                  </Text>
                </Card>

                {/* ── Ưu tiên gửi riêng cho thợ yêu thích ─────────────────── */}
                {params.favorite_helper_id && (
                  <Card style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Star size={20} color="#F59E0B" />
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: '800', fontSize: fs(15), color: tc.text }}>
                          {t('booking_send_private_to', {
                            name:
                              params.favorite_helper_name ??
                              (lang === 'en' ? 'favorite helper' : 'thợ yêu thích'),
                          })}
                        </Text>
                        <Text
                          style={{ fontSize: fs(12.5), color: tc.textSecondary, lineHeight: 17 }}
                        >
                          {t('booking_private_offer_desc')}
                        </Text>
                      </View>
                      <Switch
                        value={offerToFavorite}
                        onValueChange={setOfferToFavorite}
                        trackColor={{ true: COLORS.primary, false: COLORS.gray[300] }}
                      />
                    </View>
                  </Card>
                )}

                {/* ── Gói định kỳ ─────────────────────────────────────────── */}
                <Card style={{ gap: 10 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Repeat size={20} color={COLORS.primary} />
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '800', fontSize: fs(15), color: tc.text }}>
                        {t('booking_set_recurring')}
                      </Text>
                      <Text style={{ fontSize: fs(12.5), color: tc.textSecondary, lineHeight: 17 }}>
                        {t('booking_recurring_desc')}
                      </Text>
                    </View>
                    <Switch
                      value={isRecurring}
                      onValueChange={setIsRecurring}
                      trackColor={{ true: COLORS.primary, false: COLORS.gray[300] }}
                    />
                  </View>

                  {isRecurring && (
                    <View style={{ gap: 10 }}>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        {(
                          [
                            { key: 'weekly', label: t('booking_weekly') },
                            { key: 'monthly', label: t('booking_monthly') },
                          ] as const
                        ).map(opt => (
                          <TouchableOpacity
                            key={opt.key}
                            activeOpacity={0.8}
                            onPress={() => setRecurringFreq(opt.key)}
                            style={{
                              paddingHorizontal: 14,
                              paddingVertical: 8,
                              borderRadius: 999,
                              backgroundColor:
                                recurringFreq === opt.key ? COLORS.primary : COLORS.gray[100],
                            }}
                          >
                            <Text
                              style={{
                                fontWeight: '700',
                                fontSize: fs(13),
                                color: recurringFreq === opt.key ? '#fff' : COLORS.gray[700],
                              }}
                            >
                              {opt.label}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>

                      {recurringFreq === 'weekly' ? (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                          {(lang === 'en'
                            ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                            : ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']
                          ).map((label, idx) => {
                            const active = recurringWeekdays.includes(idx);
                            return (
                              <TouchableOpacity
                                key={label}
                                activeOpacity={0.8}
                                onPress={() =>
                                  setRecurringWeekdays(prev =>
                                    prev.includes(idx)
                                      ? prev.filter(d => d !== idx)
                                      : [...prev, idx].sort(),
                                  )
                                }
                                style={{
                                  width: 42,
                                  height: 42,
                                  borderRadius: 14,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  backgroundColor: active ? COLORS.primary : COLORS.gray[100],
                                }}
                              >
                                <Text
                                  style={{
                                    fontWeight: '700',
                                    fontSize: fs(13),
                                    color: active ? '#fff' : COLORS.gray[700],
                                  }}
                                >
                                  {label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      ) : (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <Text style={{ fontSize: fs(13.5), color: tc.textSecondary }}>
                            {t('booking_on_day')}
                          </Text>
                          <TextInput
                            value={String(recurringMonthDay)}
                            onChangeText={v => {
                              const n = parseInt(v.replace(/\D/g, ''), 10);
                              setRecurringMonthDay(
                                Number.isFinite(n) ? Math.min(31, Math.max(1, n)) : 1,
                              );
                            }}
                            keyboardType="number-pad"
                            style={{
                              width: 56,
                              borderWidth: 1,
                              borderColor: tc.border,
                              borderRadius: 8,
                              paddingHorizontal: 10,
                              paddingVertical: 8,
                              fontSize: fs(14),
                              fontWeight: '700',
                              textAlign: 'center',
                            }}
                          />
                          <Text style={{ fontSize: fs(13.5), color: tc.textSecondary }}>
                            {t('booking_every_month')}
                          </Text>
                        </View>
                      )}
                      <Text style={{ fontSize: fs(12), color: tc.textMuted, lineHeight: 17 }}>
                        {t('booking_recurring_preview', {
                          date: formatDate(date, lang),
                          time: timeSlot,
                          duration,
                        })}
                      </Text>
                    </View>
                  )}
                </Card>

                {/* ── Chọn hạng thợ (R44) ──────────────────────────────────── */}
                <Card
                  variant="accent"
                  style={{
                    gap: 14,
                    padding: 16,
                    backgroundColor: PALETTE.brandTint,
                    borderColor: PALETTE.brandVivid,
                    borderWidth: 1.5,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: RADII.md,
                        backgroundColor: PALETTE.brandSoft,
                        borderWidth: 1,
                        borderColor: PALETTE.brandBorder,
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Award size={21} color={PALETTE.brandDeep} strokeWidth={2} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontWeight: '800', fontSize: fs(17), color: PALETTE.ink }}>
                        {lang === 'en' ? 'Choose helper tier' : 'Chọn hạng thợ'}
                      </Text>
                      <Text
                        style={{
                          fontSize: fs(13),
                          fontWeight: '600',
                          color: PALETTE.brandDeep,
                          marginTop: 2,
                          lineHeight: 18,
                        }}
                      >
                        {lang === 'en'
                          ? 'Higher tier, top-rated helpers — price follows your selected tier'
                          : 'Hạng càng cao, thợ càng giỏi — giá theo hạng bạn chọn'}
                      </Text>
                    </View>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {BOOKING_TIER_OPTIONS.map(opt => {
                      const active = requestedTier === opt.key;
                      return (
                        <TouchableOpacity
                          key={opt.key}
                          activeOpacity={0.82}
                          onPress={() => setRequestedTier(opt.key)}
                          style={{
                            flex: 1,
                            position: 'relative',
                            minHeight: 118,
                            paddingTop: 26,
                            paddingBottom: 12,
                            paddingHorizontal: 6,
                            borderRadius: RADII.md,
                            borderWidth: active ? 2 : 1,
                            borderColor: active ? PALETTE.brandDeep : PALETTE.borderStrong,
                            backgroundColor: active ? PALETTE.brandSoft : PALETTE.surface,
                            alignItems: 'center',
                            justifyContent: 'flex-start',
                            gap: 3,
                          }}
                        >
                          {active && (
                            <View
                              style={{
                                position: 'absolute',
                                top: 5,
                                right: 5,
                                width: 18,
                                height: 18,
                                borderRadius: 9,
                                backgroundColor: PALETTE.brand,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Check size={11} color="#FFFFFF" strokeWidth={3} />
                            </View>
                          )}
                          <Text
                            numberOfLines={1}
                            style={{
                              fontWeight: '800',
                              fontSize: fs(15.5),
                              color: active ? PALETTE.brandDeep : PALETTE.ink,
                              textAlign: 'center',
                            }}
                          >
                            {lang === 'en' ? opt.label_en : opt.label}
                          </Text>
                          <Text
                            style={{
                              fontSize: fs(14.5),
                              fontWeight: '800',
                              color: PALETTE.brandDeep,
                              marginTop: 1,
                              ...TABULAR_NUMS,
                            }}
                          >
                            {opt.multText}
                          </Text>
                          <Text
                            style={{
                              fontSize: fs(11.5),
                              fontWeight: active ? '700' : '600',
                              color: active ? PALETTE.ink : PALETTE.inkSecondary,
                              textAlign: 'center',
                              lineHeight: 15,
                              marginTop: 3,
                            }}
                          >
                            {lang === 'en' ? opt.desc_en : opt.desc}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </Card>

                {/* ── Bảng tóm tắt giá (Tạm tính − Tiền giảm = Còn phải trả) ── */}
                {(() => {
                  const fmtNum = (n: number) => formatCurrency(n, lang);

                  let subtotalText = '';
                  if (currentEstimateAmount > 0 && selectedServiceData) {
                    subtotalText =
                      lang === 'en'
                        ? `From ${fmtNum(currentEstimateAmount)}₫`
                        : `Từ ${fmtNum(currentEstimateAmount)}₫`;
                  } else if (priceEstimate) {
                    subtotalText = `${fmtNum(priceEstimate.price_min)}₫ – ${fmtNum(priceEstimate.price_max)}₫`;
                  } else if (currentEstimateAmount > 0) {
                    subtotalText = `${fmtNum(currentEstimateAmount)}₫`;
                  } else {
                    subtotalText =
                      lang === 'en'
                        ? 'Formula-based upon selection'
                        : 'Tính theo công thức hạng thợ';
                  }

                  const calcDiscount = voucherPreview
                    ? voucherPreview.discount_amount > 0
                      ? voucherPreview.discount_amount
                      : currentEstimateAmount > 0
                        ? voucherPreview.discount_type === 'percent'
                          ? Math.min(
                              Math.round(
                                (currentEstimateAmount * voucherPreview.discount_value) / 100,
                              ),
                              voucherPreview.max_discount_amount ?? Infinity,
                            )
                          : voucherPreview.discount_value
                        : 0
                    : 0;

                  let discountText = '0₫';
                  if (voucherPreview) {
                    if (calcDiscount > 0) {
                      discountText = `−${fmtNum(calcDiscount)}₫`;
                    } else if (voucherPreview.discount_type === 'percent') {
                      discountText = `−${voucherPreview.discount_value}%${voucherPreview.max_discount_amount ? ` (${lang === 'en' ? 'max' : 'tối đa'} ${fmtNum(voucherPreview.max_discount_amount)}₫)` : ''}`;
                    } else {
                      discountText = `−${fmtNum(voucherPreview.discount_value)}₫`;
                    }
                  }

                  let netToPayText = '';
                  if (currentEstimateAmount > 0 && selectedServiceData) {
                    netToPayText =
                      lang === 'en'
                        ? `From ${fmtNum(Math.max(0, currentEstimateAmount - calcDiscount))}₫`
                        : `Từ ${fmtNum(Math.max(0, currentEstimateAmount - calcDiscount))}₫`;
                  } else if (priceEstimate) {
                    if (calcDiscount > 0) {
                      netToPayText = `${fmtNum(Math.max(0, priceEstimate.price_min - calcDiscount))}₫ – ${fmtNum(Math.max(0, priceEstimate.price_max - calcDiscount))}₫`;
                    } else if (voucherPreview?.discount_type === 'percent') {
                      // S16: áp cả max_discount_amount vào khoảng giá
                      const discFor = (price: number) =>
                        Math.min(
                          Math.round((price * voucherPreview.discount_value) / 100),
                          voucherPreview.max_discount_amount ?? Infinity,
                        );
                      netToPayText = `~${fmtNum(Math.max(0, priceEstimate.price_min - discFor(priceEstimate.price_min)))}₫ – ${fmtNum(Math.max(0, priceEstimate.price_max - discFor(priceEstimate.price_max)))}₫`;
                    } else {
                      netToPayText = `${fmtNum(priceEstimate.price_min)}₫ – ${fmtNum(priceEstimate.price_max)}₫`;
                    }
                  } else if (currentEstimateAmount > 0) {
                    netToPayText = `${fmtNum(Math.max(0, currentEstimateAmount - calcDiscount))}₫`;
                  } else {
                    netToPayText = voucherPreview
                      ? lang === 'en'
                        ? 'Calculated on selected helper'
                        : 'Tính theo thợ đã chọn trừ voucher'
                      : lang === 'en'
                        ? 'Calculated upon helper selection'
                        : 'Tính theo hạng thợ & khoảng cách';
                  }

                  return (
                    <Card
                      variant="warm"
                      style={{
                        borderColor: PALETTE.border,
                        borderWidth: 1,
                        gap: 12,
                        padding: 16,
                      }}
                    >
                      <Text style={{ fontSize: fs(15.5), fontWeight: '800', color: PALETTE.ink }}>
                        {lang === 'en' ? 'Price Summary' : 'Tóm tắt chi phí'}
                      </Text>
                      <View style={{ gap: 8 }}>
                        {/* Dòng 1: Tạm tính */}
                        <View
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <Text style={{ fontSize: fs(13.5), color: PALETTE.inkSecondary }}>
                            {lang === 'en' ? 'Subtotal (est.)' : 'Tạm tính'}
                          </Text>
                          <Text
                            style={{
                              fontSize: fs(14),
                              fontWeight: '700',
                              color: PALETTE.ink,
                              ...TABULAR_NUMS,
                            }}
                          >
                            {subtotalText}
                          </Text>
                        </View>

                        {/* Dòng 2: Tiền giảm */}
                        <View
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <Text
                            style={{
                              fontSize: fs(13.5),
                              color: voucherPreview ? PALETTE.brand : PALETTE.inkMuted,
                            }}
                          >
                            {lang === 'en' ? 'Voucher discount' : 'Tiền giảm'}
                          </Text>
                          <Text
                            style={{
                              fontSize: fs(14),
                              fontWeight: '700',
                              color: voucherPreview ? PALETTE.brand : PALETTE.ink,
                              ...TABULAR_NUMS,
                            }}
                          >
                            {discountText}
                          </Text>
                        </View>

                        <View
                          style={{
                            height: 1,
                            backgroundColor: PALETTE.border,
                            marginVertical: 2,
                          }}
                        />

                        {/* Dòng 3: Còn phải trả */}
                        <View
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <Text style={{ fontSize: fs(15), fontWeight: '800', color: PALETTE.ink }}>
                            {lang === 'en' ? 'Est. payment' : 'Còn phải trả'}
                          </Text>
                          <Text
                            style={{
                              fontSize: fs(17),
                              fontWeight: '800',
                              color: PALETTE.brand,
                              ...TABULAR_NUMS,
                            }}
                          >
                            {netToPayText}
                          </Text>
                        </View>
                      </View>
                    </Card>
                  );
                })()}

                {/* ── Mã giảm giá (Roadmap Phase 1 — Voucher) ──────────────── */}
                <VoucherInput
                  estimatedAmount={currentEstimateAmount || undefined}
                  value={voucherCode}
                  onApplied={(code, preview) => {
                    setVoucherCode(code);
                    setVoucherPreview(preview);
                  }}
                  onCleared={() => {
                    setVoucherCode('');
                    setVoucherPreview(null);
                  }}
                  preview={voucherPreview}
                />
              </View>
            )}
          </StepSlideView>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Bottom CTA */}
      <View
        style={{
          position: 'absolute',
          bottom:
            Platform.OS === 'web'
              ? (`calc(86px + env(safe-area-inset-bottom, 0px))` as any)
              : Math.max(Platform.OS === 'ios' ? 96 : 80, insets.bottom + 72),
          left: 0,
          right: 0,
          backgroundColor: PALETTE.surface,
          paddingHorizontal: 16,
          paddingVertical: 12,
          borderTopWidth: 1,
          borderTopColor: PALETTE.border,
          ...SHADOWS.sticky,
          zIndex: 900,
        }}
      >
        <Button
          title={step === STEPS.length - 1 ? t('booking_submit') : t('booking_continue')}
          loading={createJob.isPending}
          onPress={handleNextStep}
          icon={
            step < STEPS.length - 1 ? (
              <ArrowRight size={18} color="#fff" strokeWidth={2} />
            ) : undefined
          }
        />
      </View>

      {/* ── BOTTOM SHEET CHỌN NGÀY & GIỜ (ITEM 1) ── */}
      <DateTimePickerBottomSheet
        visible={dateTimePickerOpen}
        initialDate={date}
        initialTime={timeSlot}
        initialTab={bottomSheetInitialTab}
        onClose={() => setDateTimePickerOpen(false)}
        onConfirm={(selectedDate: string, selectedTime: string) => {
          setDate(selectedDate);
          setTimeSlot(selectedTime);
          setDateChip(null);
          clearFieldError('timeSlot');
        }}
      />

      {/* ── BOOKING SUCCESS CELEBRATION MODAL ── */}
      <Modal
        visible={!!createdJobInfo}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setCreatedJobInfo(null);
          router.replace('/(customer)/jobs');
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 360,
              backgroundColor: '#FFFFFF',
              borderRadius: 28,
              padding: 24,
              alignItems: 'center',
              ...SHADOWS.floating,
            }}
          >
            <View style={{ position: 'relative', marginBottom: 14 }}>
              <View
                style={{
                  width: 96,
                  height: 96,
                  borderRadius: 48,
                  backgroundColor: '#F0FDF4',
                  borderWidth: 2,
                  borderColor: '#BBF7D0',
                  overflow: 'hidden',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Image
                  source={require('@/assets/images/mascots/mascot-happy.jpg')}
                  style={{ width: 92, height: 92, borderRadius: 46 }}
                  resizeMode="cover"
                />
              </View>
              <View style={{ position: 'absolute', bottom: -4, right: -4 }}>
                <SuccessCheckBadge size={34} />
              </View>
            </View>

            <Text
              style={{
                fontSize: fs(19),
                fontWeight: '800',
                color: '#0F172A',
                textAlign: 'center',
              }}
            >
              {lang === 'en' ? 'Request Posted!' : 'Đăng yêu cầu thành công!'}
            </Text>

            <Text
              style={{
                fontSize: fs(13.5),
                color: '#475569',
                textAlign: 'center',
                lineHeight: 20,
                marginTop: 8,
              }}
            >
              {lang === 'en'
                ? `We are scanning nearby ${createdJobInfo?.tierLabel || ''} helpers and will match the best one within 30 seconds.`
                : `Hệ thống đang quét thợ hạng ${createdJobInfo?.tierLabel || ''} xung quanh và ghép thợ tối ưu trong vòng 30 giây.`}
            </Text>

            {!!createdJobInfo?.title && (
              <View
                style={{
                  marginTop: 12,
                  backgroundColor: '#F0FDF4',
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  width: '100%',
                }}
              >
                <Text
                  style={{
                    fontSize: fs(12.5),
                    fontWeight: '700',
                    color: '#15803D',
                    textAlign: 'center',
                  }}
                  numberOfLines={2}
                >
                  {createdJobInfo.title}
                </Text>
              </View>
            )}

            <View style={{ width: '100%', gap: 10, marginTop: 20 }}>
              {createdJobInfo?.id && (
                <Button
                  title={lang === 'en' ? 'Track Live Matching' : 'Theo dõi ghép thợ ngay'}
                  onPress={() => {
                    const targetId = createdJobInfo.id!;
                    setCreatedJobInfo(null);
                    router.replace('/(customer)/jobs');
                    setTimeout(() => {
                      router.push({ pathname: '/job-detail/[id]', params: { id: targetId } });
                    }, 60);
                  }}
                />
              )}
              <Button
                variant={createdJobInfo?.id ? 'secondary' : 'primary'}
                title={lang === 'en' ? 'View My Jobs' : 'Xem danh sách đơn'}
                onPress={() => {
                  setCreatedJobInfo(null);
                  router.replace('/(customer)/jobs');
                }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  const { fs } = useTranslation();
  const tc = useThemeColors();
  return (
    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
      <View
        style={{
          width: 20,
          height: 20,
          alignItems: 'center',
          justifyContent: 'center',
          marginTop: 1,
        }}
      >
        {icon}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: fs(12), color: tc.textMuted, fontWeight: '600' }}>{label}</Text>
        <Text style={{ fontSize: fs(14), fontWeight: '700', color: tc.text, marginTop: 2 }}>
          {value}
        </Text>
      </View>
    </View>
  );
}
