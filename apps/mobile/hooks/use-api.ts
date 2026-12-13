// hooks/use-api.ts — TanStack Query hooks cho toàn bộ app
import {
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type Query,
  type QueryKey,
} from '@tanstack/react-query';

/** Preserves previous page items only while staying on the same tab/filter key (index 2). */
function keepPreviousDataForSameFilter<T>(
  filterValue: unknown,
): (
  previousData: T | undefined,
  previousQuery: Query<T, Error, T, QueryKey> | undefined,
) => T | undefined {
  return (previousData, previousQuery) =>
    previousQuery?.queryKey?.[2] === filterValue ? previousData : undefined;
}
import apiClient from '@/services/api-client';
import { uploadFile, uploadFiles } from '@/services/upload.service';
import { syncHelperLocation } from '@/hooks/use-helper-location-sync';
import {
  cacheActiveJobs,
  cacheCustomerJobs,
  cacheJobDetail,
  enqueueAction,
  getCachedActiveJobs,
  getCachedCustomerJobs,
  getCachedJobDetail,
  isNetworkError,
  isRateLimitError,
  resolveListFallbackOnError,
  shouldFallbackToOfflineCache,
  QUEUED_OFFLINE,
  toastQueuedOffline,
} from '@/services/offline.service';
import { useOfflineStore } from '@/stores/offline.store';
import { useAuthStore } from '@/stores/auth.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useTranslation } from '@/hooks/use-i18n';
import { mapServerErrorMessage } from '@/services/i18n';
import BaseToast from 'react-native-toast-message';

// X1: Translation map for toast messages in use-api.ts
const TOAST_MAP_EN: Record<string, string> = {
  'Mã xác nhận đã gửi tới email mới': 'Verification code sent to new email',
  'Đổi email thành công': 'Email changed successfully',
  'Cập nhật thành công': 'Updated successfully',
  'Đăng việc thành công!': 'Job posted successfully!',
  'Đang phát thông báo tới các thợ trong khu vực': 'Notifying nearby helpers',
  ' BẠN ĐÃ NHẬN ĐƠN CỨU HỘ SOS!': 'YOU ACCEPTED SOS RESCUE JOB!',
  'Vui lòng di chuyển khẩn cấp đến địa chỉ khách hàng':
    'Please head urgently to the customer address',
  'Đã nhận việc thành công! ': 'Job accepted successfully!',
  'Hợp đồng đã được tạo — bạn có thể bắt đầu di chuyển đến khách.':
    'Contract created — you can now travel to customer.',
  'Nghiệm thu thành công!': 'Job inspected and completed!',
  'Cảm ơn bạn đã đánh giá': 'Thank you for your rating and review',
  'Đã gửi khiếu nại lên Ban quản trị': 'Dispute sent to Admin team',
  'Admin sẽ kiểm tra bằng chứng và phản hồi sớm nhất': 'Admin will review evidence and reply soon',
  'Đã gửi đề xuất phát sinh chi phí': 'Cost proposal submitted',
  'Chờ khách hàng xác nhận trên ứng dụng': 'Waiting for customer approval in app',
  'Đã duyệt phụ lục hợp đồng': 'Contract amendment approved',
  'Đã từ chối khoản phát sinh': 'Cost proposal declined',
  'Đã gửi bằng chứng hoàn thành!': 'Completion proof submitted!',
  'Đang chờ khách hàng kiểm tra & nghiệm thu': 'Waiting for customer inspection & review',
  'Nộp hồ sơ e-KYC thành công!': 'e-KYC profile submitted successfully!',
  'Hồ sơ đang được xét duyệt trong 24h': 'Profile is being reviewed within 24h',
  'Cập nhật tài khoản ngân hàng thành công!': 'Bank account updated successfully!',
  'Yêu cầu rút tiền đã gửi!': 'Withdrawal request submitted!',
  'Sẽ được xử lý trong 1-3 ngày làm việc': 'Will be processed in 1-3 business days',
  'Không thể đánh dấu đã đọc, vui lòng thử lại': 'Cannot mark as read, please retry',
  'Không thể đánh dấu tất cả đã đọc, vui lòng thử lại': 'Cannot mark all as read, please retry',
  'Đã thêm địa chỉ': 'Address added',
  'Đã thêm vào thợ yêu thích ': 'Added to favorite helpers',
  'Đã bỏ khỏi danh sách yêu thích': 'Removed from favorite helpers',
  'Đã đặt lại việc thành công!': 'Job re-booked successfully!',
  'Đơn mới đang ưu tiên cho thợ quen của bạn': 'New job prioritized for your familiar helper',
  'Đặt lại thất bại': 'Re-booking failed',
  'Đã mở công khai đơn hàng': 'Job opened to public',
  'Tất cả thợ gần bạn giờ có thể gửi báo giá': 'All nearby helpers can now submit quotes',
  'Đã tạo gói định kỳ ': 'Recurring plan created',
  'Hệ thống sẽ tự tạo đơn cho từng buổi sắp tới': 'System will auto-schedule upcoming sessions',
  'Đã chốt lương tháng ': 'Monthly salary finalized',
  'Tiền đã được cộng vào ví của thợ': 'Earnings credited to helper wallet',
  'Đã gửi yêu cầu bồi thường ': 'Insurance claim submitted',
  'Đội ngũ Green House sẽ xem xét và phản hồi sớm nhất':
    'Green House team will review and respond soon',
  'Đã áp mã giảm giá ': 'Promo code applied',
  'Đã gỡ mã giảm giá': 'Promo code removed',
  'Đã gửi lời mời vào nhóm': 'Team invitation sent',
  'Không gửi được lời mời': 'Could not send invitation',
  'Đã nhận lời vào nhóm ': 'Accepted team invitation',
  'Đã từ chối lời mời': 'Declined team invitation',
  'Đã bổ sung vào hồ sơ tranh chấp': 'Added evidence to dispute case',
  'Đã gửi kháng cáo': 'Appeal submitted',
  'Admin sẽ xem xét lại hồ sơ và phản hồi sớm nhất': 'Admin will review the case and respond soon',
  'Đánh giá thành công!': 'Review submitted successfully!',
  'Đã gửi phản hồi đánh giá!': 'Review response submitted!',
  'Đã gửi kháng nghị cho quản trị viên': 'Report submitted to admin',
  'Đã áp dụng điểm thành viên ': 'Loyalty points applied',
  'Đã gỡ điểm khỏi đơn': 'Loyalty points removed',
  'Đã lưu lịch làm việc ': 'Work schedule saved',
  'Đã đặt mục tiêu thu nhập ': 'Income goal saved',
  'Đã gửi yêu cầu SOS': 'SOS emergency request sent',
  'Đang chờ khách hàng xác nhận đổi người hoặc hủy đơn':
    'Waiting for customer decision to replace or cancel',
  'Đã thu hồi yêu cầu SOS': 'SOS request retracted',
  'Không thu hồi được yêu cầu SOS': 'Could not retract SOS request',
  'Đã đồng ý đổi người — đang tìm thợ thay thế': 'Agreed to replace — finding replacement helper',
  'Đã hủy đơn hàng & nhận hoàn tiền': 'Job cancelled & refund processed',
  'Thao tác thất bại': 'Action failed',
  'Đã có lỗi xảy ra': 'An error occurred',
  'Không thể thêm thợ yêu thích': 'Cannot add favorite helper',
  'Không thể bỏ thợ yêu thích': 'Cannot remove favorite helper',
  'Không gửi được': 'Failed to send',
  'Không áp dụng được điểm': 'Cannot apply points',
  'Không lưu được lịch làm việc': 'Cannot save work schedule',
  'Không đặt được mục tiêu': 'Cannot set income goal',
};

// X1: Bọc Toast.show để tự động dịch sang tiếng Anh khi chế độ ngôn ngữ là 'en'
const Toast = {
  ...BaseToast,
  show: (options: any) => {
    const lang = useSettingsStore.getState().language;
    let t1 = options?.text1;
    let t2 = options?.text2;

    if (lang === 'en') {
      if (typeof t1 === 'string') {
        t1 = TOAST_MAP_EN[t1.trim()] || mapServerErrorMessage(t1, 'en');
      }
      if (typeof t2 === 'string') {
        t2 = TOAST_MAP_EN[t2.trim()] || mapServerErrorMessage(t2, 'en');
      }
    }

    BaseToast.show({
      ...options,
      text1: t1,
      text2: t2,
    });
  },
};

// ─── Auth ──────────────────────────────────────────────────────────────────────

export function useLogin() {
  return useMutation({
    mutationFn: (data: { phone: string; password: string }) => apiClient.post('/auth/login', data),
  });
}

export function useRegister() {
  return useMutation({
    mutationFn: (data: { phone: string; full_name: string; password: string; email?: string }) =>
      apiClient.post('/auth/register', data),
  });
}

export function useVerifyOtp() {
  return useMutation({
    mutationFn: (data: { phone: string; otp: string }) => apiClient.post('/auth/otp/verify', data),
  });
}

export function useResendOtp() {
  return useMutation({
    mutationFn: (phone: string) => apiClient.post('/auth/otp/send', { phone }),
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: (data: { email?: string; phone?: string } | string) => {
      const payload =
        typeof data === 'string'
          ? data.includes('@')
            ? { email: data.trim() }
            : { phone: data.trim() }
          : data;
      return apiClient.post('/auth/forgot-password', payload);
    },
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (data: { email?: string; phone?: string; otp: string; new_password: string }) =>
      apiClient.post('/auth/reset-password', data),
  });
}

export function useVerifyEmail() {
  return useMutation({
    mutationFn: (data: { email: string; otp: string }) =>
      apiClient.post('/auth/verify-email', data),
  });
}

export function useResendEmailOtp() {
  return useMutation({
    mutationFn: (email: string) => apiClient.post('/auth/verify-email/resend', { email }),
  });
}

// ─── Profile ───────────────────────────────────────────────────────────────────

export function useMyProfile() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['profile', 'me'],
    queryFn: async () => {
      const { data } = await apiClient.get('/users/me');
      return data.data;
    },
    enabled: !!isAuth,
  });
}

// B95: đổi email có xác minh mã gửi tới email mới
export function useRequestEmailChange() {
  return useMutation({
    mutationFn: (newEmail: string) =>
      apiClient.post('/auth/email/change-request', { new_email: newEmail }),
    onSuccess: () => {
      Toast.show({ type: 'success', text1: 'Mã xác nhận đã gửi tới email mới' });
    },
  });
}

export function useConfirmEmailChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ newEmail, otp }: { newEmail: string; otp: string }) =>
      apiClient.post('/auth/email/change-confirm', { new_email: newEmail, otp }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['me'] });
      Toast.show({ type: 'success', text1: 'Đổi email thành công' });
    },
  });
}

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: {
      full_name?: string;
      email?: string;
      avatar?: string;
      gender?: 'male' | 'female' | 'other';
    }) => apiClient.patch('/users/me', dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profile', 'me'] });
      Toast.show({ type: 'success', text1: 'Cập nhật thành công' });
    },
  });
}

export function useSwitchRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (activeRole: 'customer' | 'helper') =>
      apiClient.patch('/users/me/role', { active_role: activeRole }),
    onMutate: async (activeRole: 'customer' | 'helper') => {
      // G8: Lưu lại snapshot cache trước đó để rollback nếu server lỗi
      await qc.cancelQueries({ queryKey: ['profile', 'me'] });
      const previousProfile = qc.getQueryData(['profile', 'me']);

      qc.setQueryData(['profile', 'me'], (old: any) => {
        if (!old) return old;
        const updatedRoles = Array.isArray(old.roles) ? [...old.roles] : [];
        if (!updatedRoles.includes(activeRole)) updatedRoles.push(activeRole);
        return {
          ...old,
          roles: updatedRoles,
          active_role: activeRole,
        };
      });

      return { previousProfile };
    },
    onError: (_err, _activeRole, context) => {
      // G8: Khi server đổi vai trò lỗi, khôi phục lại cache trước đó và invalidate để fetch lại dữ liệu đúng
      if (context?.previousProfile) {
        qc.setQueryData(['profile', 'me'], context.previousProfile);
      }
      qc.invalidateQueries({ queryKey: ['profile', 'me'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      qc.invalidateQueries({ queryKey: ['helper'] });
      qc.invalidateQueries({ queryKey: ['wallet'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
    },
    onSuccess: (_data, activeRole) => {
      qc.setQueryData(['profile', 'me'], (old: any) => {
        if (!old) return old;
        const updatedRoles = Array.isArray(old.roles) ? [...old.roles] : [];
        if (!updatedRoles.includes(activeRole)) updatedRoles.push(activeRole);
        return {
          ...old,
          roles: updatedRoles,
          active_role: activeRole,
        };
      });
      qc.invalidateQueries({ queryKey: ['profile', 'me'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      qc.invalidateQueries({ queryKey: ['helper'] });
      qc.invalidateQueries({ queryKey: ['wallet'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
    },
  });
}

// ─── Services ──────────────────────────────────────────────────────────────────

export function useServices() {
  return useQuery({
    queryKey: ['services'],
    queryFn: async () => {
      const t0 = Date.now();
      try {
        const { data } = await apiClient.get('/services');
        return data.data as {
          _id: string;
          name: string;
          slug: string;
          icon?: string;
          description?: string;
          base_price?: number;
          pricing_unit?: string;
          base_price_min?: number;
          base_price_max?: number;
          price_range_min?: number;
          price_range_max?: number;
          platform_fee_percent?: number;
          pricing_model?: 'quote' | 'fixed'; // Feature 7: giá cam kết
          fixed_price?: number;
        }[];
      } catch (err) {
        const ms = Date.now() - t0;
        if (__DEV__) console.warn(`[API Timing] GET /services FAILED after ${ms}ms`, err);
        throw err;
      }
    },
    staleTime: 10 * 60 * 1000,
  });
}

// ─── Jobs (Customer & Helper) ──────────────────────────────────────────────────

export function useMyJobs(status?: string, page?: number, limit?: number) {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  const qc = useQueryClient();
  const queryKey = ['jobs', 'my', status, page, limit] as const;
  return useQuery({
    queryKey,
    placeholderData: keepPreviousDataForSameFilter(status),
    queryFn: async () => {
      const t0 = Date.now();
      try {
        const params: Record<string, any> = {};
        if (status) params.status = status;
        if (page) params.page = page;
        if (limit) params.limit = limit;
        const { data } = await apiClient.get('/jobs/my', { params });
        void cacheCustomerJobs(data.data);
        useOfflineStore.getState().setFromCache(false);
        return data.data;
      } catch (err) {
        const ms = Date.now() - t0;
        if (__DEV__) console.warn(`[API Timing] GET /jobs/my FAILED after ${ms}ms`, err);
        if (shouldFallbackToOfflineCache(err)) {
          const prev = qc.getQueryData(queryKey);
          const cached = await getCachedCustomerJobs<any>();
          const fallback = resolveListFallbackOnError(err, prev, cached);
          if (fallback) {
            useOfflineStore.getState().setFromCache(true);
            return fallback;
          }
        }
        throw err;
      }
    },
    // Khách chưa đăng nhập: không gọi API (sẽ 401) — màn hình chính của khách
    // hiển thị nội dung công khai, không cần danh sách đơn của mình.
    enabled: !!isAuth,
  });
}

/** B2: tuỳ chọn tính lại tuyến cho chi tiết đơn — GPS thật + buộc server tính lại. */
export interface JobDetailRouteOptions {
  lat?: number;
  lng?: number;
  refreshRoute?: boolean;
  /** Tăng mỗi lần bấm thử lại để query key đổi và tự fetch lại (kể cả khi GPS không đổi). */
  nonce?: number;
}

export function useJobDetail(jobId?: string, routeOpts?: JobDetailRouteOptions) {
  return useQuery({
    queryKey: [
      'job',
      jobId,
      routeOpts?.lat != null ? Number(routeOpts.lat.toFixed(3)) : undefined,
      routeOpts?.lng != null ? Number(routeOpts.lng.toFixed(3)) : undefined,
      routeOpts?.refreshRoute ? 1 : 0,
      routeOpts?.nonce ?? 0,
    ],
    queryFn: async () => {
      try {
        // B2: gửi GPS thật + refresh_route để server tính lại tuyến từ vị trí hiện tại.
        const params = new URLSearchParams();
        if (routeOpts?.lat != null && routeOpts?.lng != null) {
          params.set('lat', String(routeOpts.lat));
          params.set('lng', String(routeOpts.lng));
        }
        if (routeOpts?.refreshRoute) params.set('refresh_route', '1');
        const qs = params.toString();
        const { data } = await apiClient.get(`/jobs/${jobId}${qs ? `?${qs}` : ''}`);
        // Feature 16: lưu cache chi tiết đơn để xem offline
        void cacheJobDetail(data.data);
        useOfflineStore.getState().setFromCache(false);
        return data.data;
      } catch (err) {
        // R15-1c: Mất mạng hoặc bị 429 rate limit → trả bản cache (nếu có) thay vì màn hình lỗi
        if (shouldFallbackToOfflineCache(err) && jobId) {
          const cached = await getCachedJobDetail(jobId);
          if (cached) {
            useOfflineStore.getState().setFromCache(true);
            return cached;
          }
        }
        throw err;
      }
    },
    enabled: !!jobId,
    // B4: trạng thái giao đơn (helper_id / status) đổi phía server bất cứ lúc
    // nào khi khách chọn báo giá — màn chi tiết đang mở không được chỉ trông
    // chờ socket event (lỡ 1 event vì socket rớt / tab nền là mất luôn, không
    // phát lại). Poll cùng nhịp 15s như useJobQuotes + fetch mới mỗi lần mở
    // màn, để thẻ tiến độ của thợ được giao hiện lại chậm nhất sau 15s thay
    // vì kẹt ở snapshot cũ (helper_id null) vô thời hạn. Nhịp 15s này cũng
    // giữ badge trạng thái ("Có báo giá") khớp với danh sách báo giá sau khi
    // server hết hạn báo giá (B3: sweep 5 phút).
    refetchInterval: 15_000,
    refetchOnMount: 'always',
  });
}

export function useJobQuotes(jobId?: string) {
  return useQuery({
    queryKey: ['job', jobId, 'quotes'],
    queryFn: async () => {
      const { data } = await apiClient.get(`/jobs/${jobId}/quotes`);
      return data.data;
    },
    enabled: !!jobId,
    refetchInterval: 15000,
  });
}

export interface FormulaPriceBreakdown {
  tier: 'premium' | 'plus' | 'standard';
  tier_label: string;
  tier_multiplier: number;
  base_price: number;
  pricing_unit: string;
  hours: number | null;
  unit_quantity: number;
  labor_cost: number;
  distance_km: number | null;
  distance_estimated: boolean;
  free_km: number;
  km_surcharge: number;
  total_price: number;
  platform_fee_percent: number;
  platform_fee: number;
  helper_receives: number;
}

export interface TopHelperCandidate {
  helper_id: string;
  full_name: string;
  avatar?: string | null;
  rating: number;
  total_reviews: number;
  completed_jobs: number;
  years_experience: number;
  score: number;
  tier: 'premium' | 'plus' | 'standard';
  tier_label: string;
  tier_multiplier: number;
  distance_km: number | null;
  distance_estimated: boolean;
  estimated_minutes?: number | null;
  accepted_at?: string | null;
  total_price: number;
  price_breakdown: FormulaPriceBreakdown;
}

export interface TopHelpersResponse {
  helpers: TopHelperCandidate[];
  total_active_acceptances: number;
  helpers_needed?: number;
  selected_helpers_count?: number;
  has_accepted?: boolean;
  my_acceptance?: { helper_id: string; accepted_at: string; status: string } | null;
}

export function useJobTopHelpers(jobId?: string) {
  return useQuery({
    queryKey: ['job', jobId, 'top-helpers'],
    queryFn: async () => {
      const { data } = await apiClient.get(`/jobs/${jobId}/top-helpers`);
      return data.data as TopHelpersResponse;
    },
    enabled: !!jobId,
    refetchInterval: 15000,
  });
}

export function useAcceptJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/jobs/${jobId}/accept`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['job', jobId, 'top-helpers'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useWithdrawAcceptance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/jobs/${jobId}/accept/withdraw`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['job', jobId, 'top-helpers'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useRegisterInterest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/jobs/${jobId}/register-interest`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'available'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useUnregisterInterest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.delete(`/jobs/${jobId}/register-interest`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'available'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useSelectHelper() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      jobId,
      helper_id,
      scheduled_at,
    }: {
      jobId: string;
      helper_id: string;
      scheduled_at?: string;
    }) => apiClient.post(`/jobs/${jobId}/select-helper`, { helper_id, scheduled_at }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['job', vars.jobId, 'top-helpers'] });
      qc.invalidateQueries({ queryKey: ['job', vars.jobId, 'contract'] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useJobContract(jobId?: string) {
  return useQuery({
    queryKey: ['job', jobId, 'contract'],
    queryFn: async () => {
      const { data } = await apiClient.get(`/jobs/${jobId}/contract`);
      return data.data;
    },
    enabled: !!jobId,
  });
}

export function useCreateJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (dto: any) =>
      apiClient.post('/jobs', {
        ...dto,
        photos: await uploadFiles(dto?.photos),
        videos: await uploadFiles(dto?.videos),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      Toast.show({
        type: 'success',
        text1: 'Đăng việc thành công!',
        text2: 'Đang phát thông báo tới các thợ trong khu vực',
      });
    },
  });
}

export function useCreateSosJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: {
      category: string;
      title: string;
      description: string;
      address: any;
      photos?: string[];
    }) => uploadFiles(dto.photos).then(photos => apiClient.post('/jobs/sos', { ...dto, photos })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
    },
  });
}

export function useAcceptSosJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/jobs/${jobId}/sos-accept`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      Toast.show({
        type: 'success',
        text1: ' BẠN ĐÃ NHẬN ĐƠN CỨU HỘ SOS!',
        text2: 'Vui lòng di chuyển khẩn cấp đến địa chỉ khách hàng',
      });
    },
  });
}

/**
 * Feature 7 (Giá cam kết) + Feature 9 (Đơn bảo hành): thợ nhận việc trực tiếp
 * qua POST /jobs/:jobId/accept-fixed — không qua vòng báo giá.
 */
export function useAcceptFixedPrice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/jobs/${jobId}/accept-fixed`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      Toast.show({
        type: 'success',
        text1: 'Đã nhận việc thành công! ',
        text2: 'Hợp đồng đã được tạo — bạn có thể bắt đầu di chuyển đến khách.',
      });
    },
  });
}

/**
 * Feature 9 (Đơn bảo hành 1 chạm): khách tạo đơn bảo hành miễn phí từ đơn gốc
 * đã hoàn thành còn hạn — POST /jobs/:jobId/warranty. Trả về đơn bảo hành mới.
 */
export function useCreateWarrantyJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (
      args:
        | string
        | {
            sourceJobId: string;
            issue_description?: string;
            preferred_date?: string;
            preferred_time_start?: string;
          },
    ) => {
      const sourceJobId = typeof args === 'string' ? args : args.sourceJobId;
      const body =
        typeof args === 'string'
          ? {}
          : {
              issue_description: args.issue_description,
              preferred_date: args.preferred_date,
              preferred_time_start: args.preferred_time_start,
            };
      const { data } = await apiClient.post(`/jobs/${sourceJobId}/warranty`, body);
      return data.data as { _id: string };
    },
    onSuccess: (newJob, args) => {
      const sourceJobId = typeof args === 'string' ? args : args.sourceJobId;
      qc.invalidateQueries({ queryKey: ['job', sourceJobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['job', newJob?._id] });
    },
  });
}

export function useSelectQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, ...dto }: { jobId: string; quote_id: string; scheduled_at?: string }) =>
      apiClient.post(`/jobs/${jobId}/select-quote`, dto),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
    },
  });
}

// A89: Khách hàng từ chối báo giá của thợ
export function useRejectQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, quoteId, reason }: { jobId: string; quoteId: string; reason?: string }) =>
      apiClient.post(`/jobs/${jobId}/quotes/${quoteId}/reject`, { reason }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['job-quotes', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
    },
  });
}

// A95: Lấy toàn bộ lịch sử SOS của đơn hàng
export function useJobSosHistory(jobId?: string) {
  return useQuery({
    queryKey: ['sos-history', jobId],
    queryFn: async () => {
      if (!jobId) return [];
      const { data } = await apiClient.get(`/sos-backup/history/by-job/${jobId}`);
      return data.data ?? data;
    },
    enabled: Boolean(jobId),
  });
}

export function useCancelJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, reason }: { jobId: string; reason: string }) =>
      apiClient.patch(`/jobs/${jobId}/cancel`, { reason }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useRejectJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/jobs/${jobId}/reject`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['quotes', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'available'] });
      qc.invalidateQueries({ queryKey: ['jobs', 'skipped'] });
      qc.invalidateQueries({ queryKey: ['jobs', 'demand-map'] });
    },
  });
}

export function useUnrejectJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/jobs/${jobId}/unreject`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['quotes', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'available'] });
      qc.invalidateQueries({ queryKey: ['jobs', 'skipped'] });
      qc.invalidateQueries({ queryKey: ['jobs', 'demand-map'] });
    },
  });
}

export function useSkippedJobs(
  page = 1,
  enabled = true,
  coords?: { lat?: number; lng?: number } | null,
) {
  return useQuery({
    enabled,
    queryKey: ['jobs', 'skipped', page, coords?.lat, coords?.lng],
    queryFn: async () => {
      const { data } = await apiClient.get('/jobs/skipped', {
        params: {
          page,
          lat: coords?.lat,
          lng: coords?.lng,
        },
      });
      return data.data;
    },
  });
}

export function useUpdateJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, data }: { jobId: string; data: any }) =>
      apiClient.patch(`/jobs/${jobId}`, data),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useApproveJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      jobId,
      rating,
      review,
      payment_method,
    }: {
      jobId: string;
      rating: number;
      review?: string;
      payment_method?: string;
    }) => apiClient.patch(`/jobs/${jobId}/approve`, { rating, review, payment_method }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['wallet'] });
      qc.invalidateQueries({ queryKey: ['transactions'] });
      Toast.show({
        type: 'success',
        text1: 'Nghiệm thu thành công!',
        text2: 'Cảm ơn bạn đã đánh giá',
      });
    },
  });
}

export function useOpenDispute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      jobId,
      reason,
      photos,
      evidence_photos,
    }: {
      jobId: string;
      reason: string;
      photos?: string[];
      evidence_photos?: string[];
    }) => {
      const photoList = photos || evidence_photos;
      const uploadedPhotos = await uploadFiles(photoList);
      return apiClient.post(`/jobs/${jobId}/dispute`, {
        reason,
        photos: uploadedPhotos,
      });
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      Toast.show({
        type: 'info',
        text1: 'Đã gửi khiếu nại lên Ban quản trị',
        text2: 'Admin sẽ kiểm tra bằng chứng và phản hồi sớm nhất',
      });
    },
  });
}

export function useProposeAmendment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      jobId,
      additional_labor_cost,
      additional_materials_cost,
      reason,
      photos,
    }: {
      jobId: string;
      additional_labor_cost?: number;
      additional_materials_cost?: number;
      reason: string;
      photos?: string[];
    }) => {
      const uploaded = await uploadFiles(photos);
      return apiClient.post(`/jobs/${jobId}/contract/amendments`, {
        additional_labor_cost,
        additional_materials_cost,
        reason,
        photos: uploaded,
      });
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId, 'contract'] });
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      Toast.show({
        type: 'success',
        text1: 'Đã gửi đề xuất phát sinh chi phí',
        text2: 'Chờ khách hàng xác nhận trên ứng dụng',
      });
    },
  });
}

export function useRespondAmendment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      jobId,
      amendmentId,
      action,
      decision,
      reason,
    }: {
      jobId: string;
      amendmentId: string;
      action?: 'accept' | 'reject';
      decision?: 'accept' | 'reject';
      reason?: string;
    }) =>
      apiClient.patch(`/jobs/${jobId}/contract/amendments/${amendmentId}`, {
        action: action || decision || 'reject',
        reason,
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId, 'contract'] });
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      Toast.show({
        type: 'success',
        text1:
          vars.action === 'accept' ? 'Đã duyệt phụ lục hợp đồng' : 'Đã từ chối khoản phát sinh',
      });
    },
  });
}

// ─── Jobs (Helper) ─────────────────────────────────────────────────────────────

export function useAvailableJobs(
  serviceId?: string,
  page = 1,
  enabled = true,
  coords?: { lat?: number; lng?: number } | null,
) {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  const qc = useQueryClient();
  const queryKey = ['jobs', 'available', serviceId, page, coords?.lat, coords?.lng] as const;
  return useQuery({
    enabled: Boolean(isAuth && enabled),
    queryKey,
    placeholderData: keepPreviousDataForSameFilter(serviceId),
    queryFn: async () => {
      try {
        const { data } = await apiClient.get('/jobs/available', {
          params: {
            service_id: serviceId,
            page,
            lat: coords?.lat,
            lng: coords?.lng,
          },
        });
        return data.data;
      } catch (err) {
        const prev = qc.getQueryData(queryKey);
        const fallback = resolveListFallbackOnError(err, prev, null);
        if (fallback) {
          useOfflineStore.getState().setFromCache(true);
          return fallback;
        }
        throw err;
      }
    },
    refetchInterval: 30000,
  });
}

// ─── Bản đồ nhu cầu (Roadmap Phase 2 — Feature 15) ──────────────────────────

export interface DemandArea {
  district: string;
  city: string;
  lat: number | null;
  lng: number | null;
  open_jobs: number;
  fixed_price_jobs?: number;
  ai_priced_jobs?: number;
}

export function useDemandMap() {
  return useQuery({
    queryKey: ['jobs', 'demand-map'],
    queryFn: async () => {
      const { data } = await apiClient.get('/jobs/demand-map');
      return data.data as DemandArea[];
    },
    staleTime: 60 * 1000,
  });
}

export function useHelperJobs(status?: string, page?: number, limit?: number) {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  const qc = useQueryClient();
  const queryKey = ['jobs', 'helper', status, page, limit] as const;
  return useQuery({
    queryKey,
    enabled: !!isAuth,
    placeholderData: keepPreviousDataForSameFilter(status),
    queryFn: async () => {
      try {
        const params: Record<string, any> = {};
        if (status) params.status = status;
        if (page) params.page = page;
        if (limit) params.limit = limit;
        const { data } = await apiClient.get('/jobs/helper/my', { params });
        const payload = data.data;
        const items = Array.isArray(payload) ? payload : (payload?.items ?? []);
        // Feature 16: snapshot danh sách đơn đang làm (tab "Đang thực hiện")
        // làm cache offline chính của thợ (chỉ lưu khi danh sách khác rỗng).
        if (!status || status.includes('confirmed')) {
          void cacheActiveJobs(items);
        }
        useOfflineStore.getState().setFromCache(false);
        return payload;
      } catch (err) {
        const prev = qc.getQueryData(queryKey);
        const cached = !status || status.includes('confirmed') ? await getCachedActiveJobs() : null;
        const fallback = resolveListFallbackOnError(err, prev, cached);
        if (fallback) {
          useOfflineStore.getState().setFromCache(true);
          return fallback;
        }
        throw err;
      }
    },
  });
}

export function useSubmitQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      jobId,
      ...dto
    }: {
      jobId: string;
      labor_cost: number;
      materials_cost?: number;
      estimated_duration: number;
      notes?: string;
      available_date?: string;
    }) => {
      syncHelperLocation();
      return apiClient.post(`/jobs/${jobId}/quotes`, dto);
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useHelperOnTheWay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: string) => {
      try {
        return await apiClient.patch(`/jobs/${jobId}/on-the-way`);
      } catch (err) {
        // Feature 16: mất mạng → xếp hàng offline, trả sentinel thay vì ném lỗi
        if (isNetworkError(err)) {
          await enqueueAction('on_the_way', jobId);
          toastQueuedOffline(err);
          return QUEUED_OFFLINE as unknown as Awaited<ReturnType<typeof apiClient.patch>>;
        }
        throw err;
      }
    },
    onSuccess: (res, jobId) => {
      if (!(res as { queued_offline?: boolean } | undefined)?.queued_offline) {
        // R23 Mục 1: kích hoạt useLiveGps ngay lập tức không chờ poll 15s
        qc.setQueriesData<{ _id: string }[]>({ queryKey: ['jobs', 'live-travel'] }, old => {
          const list = Array.isArray(old) ? old : [];
          return list.some(j => String(j._id) === String(jobId)) ? list : [...list, { _id: jobId }];
        });
        qc.refetchQueries({ queryKey: ['jobs', 'live-travel'] });
      }
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useHelperArrived() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: string) => {
      try {
        return await apiClient.patch(`/jobs/${jobId}/arrived`);
      } catch (err) {
        if (isNetworkError(err)) {
          await enqueueAction('arrived', jobId);
          toastQueuedOffline(err);
          return QUEUED_OFFLINE as unknown as Awaited<ReturnType<typeof apiClient.patch>>;
        }
        throw err;
      }
    },
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'live-travel'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useStartJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: string) => {
      try {
        return await apiClient.patch(`/jobs/${jobId}/start`);
      } catch (err) {
        if (isNetworkError(err)) {
          await enqueueAction('start', jobId);
          toastQueuedOffline(err);
          return QUEUED_OFFLINE as unknown as Awaited<ReturnType<typeof apiClient.patch>>;
        }
        throw err;
      }
    },
    onSuccess: (_, jobId) => qc.invalidateQueries({ queryKey: ['job', jobId] }),
  });
}

export function useCompleteJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      jobId,
      completion_photos,
      completion_videos,
      completion_notes,
    }: {
      jobId: string;
      completion_photos?: string[];
      completion_videos?: string[];
      completion_notes?: string;
    }) => {
      // Upload ảnh/video TRƯỚC: bước này cần mạng — nếu upload lỗi mạng thì
      // ném lỗi như cũ (hàng đợi offline chỉ mang payload đã có URL sẵn).
      const [photos, videos] = await Promise.all([
        uploadFiles(completion_photos),
        uploadFiles(completion_videos),
      ]);
      const payload = {
        completion_photos: photos,
        completion_videos: videos,
        completion_notes,
      };
      try {
        return await apiClient.patch(`/jobs/${jobId}/complete`, payload);
      } catch (err) {
        // Feature 16: payload đã sẵn sàng (ảnh đã upload) mà PATCH mất mạng
        // → xếp hàng offline, flush sẽ gửi lại nguyên payload này.
        if (isNetworkError(err)) {
          await enqueueAction('complete', jobId, payload as Record<string, unknown>);
          toastQueuedOffline(err);
          return QUEUED_OFFLINE as unknown as Awaited<ReturnType<typeof apiClient.patch>>;
        }
        throw err;
      }
    },
    onSuccess: (res, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      if ((res as unknown as { queued_offline?: boolean })?.queued_offline) return;
      Toast.show({
        type: 'success',
        text1: 'Đã gửi bằng chứng hoàn thành!',
        text2: 'Đang chờ khách hàng kiểm tra & nghiệm thu',
      });
    },
  });
}

// B5g: [Helper] Xác nhận đã nhận tiền mặt — POST /jobs/:id/confirm-cash.
// Server chỉ set helper_cash_confirmed = true cho thợ của đơn; không có UI
// nào gọi endpoint này nên nghiệm thu tiền mặt không thỏa được cổng P0-4 ở
// approveCompletion (R10: CHỈ helper_cash_confirmed mới mở gate) và đơn tiền
// mặt kẹt ở bước 7. Nút chỉ hiện ở pending_review + luồng tiền mặt (xem
// utils/cash-confirm.ts — màn helper-job-detail).
export function useConfirmCashPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/jobs/${jobId}/confirm-cash`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      Toast.show({
        type: 'success',
        text1: 'Đã xác nhận nhận tiền mặt',
        text2: 'Khách hàng có thể nghiệm thu đơn tiền mặt',
      });
    },
  });
}

// ─── Helper Profile ────────────────────────────────────────────────────────────

export function useHelperProfile() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['helper', 'profile'],
    queryFn: async () => {
      const { data } = await apiClient.get('/helpers/me/profile');
      return data.data;
    },
    enabled: !!isAuth,
    staleTime: 30000,
  });
}

export function useSetHelperStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (status: 'online' | 'offline') => apiClient.patch('/helpers/me/status', { status }),
    onMutate: async (newStatus: 'online' | 'offline') => {
      // 1. Hủy bất kỳ refetch nào đang chạy để không ghi đè cập nhật lạc quan
      await qc.cancelQueries({ queryKey: ['helper', 'profile'] });

      // 2. Snapshot giá trị cache hiện tại để rollback nếu có lỗi
      const previousProfile = qc.getQueryData<any>(['helper', 'profile']);

      // 3. Cập nhật lạc quan ngay lập tức trong cache
      qc.setQueryData(['helper', 'profile'], (old: any) => ({
        ...old,
        status: newStatus,
      }));

      return { previousProfile };
    },
    onError: (err: any, _newStatus, context: any) => {
      // Rollback lại trạng thái cũ nếu server trả về lỗi
      if (context?.previousProfile !== undefined) {
        qc.setQueryData(['helper', 'profile'], context.previousProfile);
      }
      const msg = err?.response?.data?.message || 'Không thể cập nhật trạng thái';
      Toast.show({ type: 'error', text1: msg });
    },
    onSuccess: (res: any) => {
      const serverProfile = res?.data?.data;
      if (serverProfile) {
        qc.setQueryData(['helper', 'profile'], (old: any) => ({
          ...(old || {}),
          ...serverProfile,
        }));
      }
    },
    onSettled: () => {
      // Đồng bộ lại dữ liệu chính xác từ backend
      qc.invalidateQueries({ queryKey: ['helper', 'profile'] });
    },
  });
}

export function useSubmitKyc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: {
      id_card_number: string;
      id_card_front: string;
      id_card_back: string;
      selfie_photo: string;
    }) =>
      Promise.all([
        uploadFile(dto.id_card_front),
        uploadFile(dto.id_card_back),
        uploadFile(dto.selfie_photo),
      ]).then(([id_card_front, id_card_back, selfie_photo]) =>
        apiClient.post('/helpers/me/kyc', { ...dto, id_card_front, id_card_back, selfie_photo }),
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['helper', 'profile'] });
      Toast.show({
        type: 'success',
        text1: 'Nộp hồ sơ e-KYC thành công!',
        text2: 'Hồ sơ đang được xét duyệt trong 24h',
      });
    },
  });
}

export function useUpdateBankAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: { bank_name: string; account_number: string; account_name: string }) =>
      apiClient.put('/helpers/me/bank-account', dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['helper', 'profile'] });
      Toast.show({ type: 'success', text1: 'Cập nhật tài khoản ngân hàng thành công!' });
    },
  });
}

export function useUpdateHelperLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      loc: [number, number] | { coordinates: [number, number]; source: 'manual' | 'gps' },
    ) =>
      apiClient.patch(
        '/helpers/me/location',
        Array.isArray(loc) ? { coordinates: loc, source: 'auto' } : loc,
      ),
    onSuccess: (res: any) => {
      // Cập nhật vị trí vào cache nhưng KHÔNG invalidate ['helper', 'profile']
      // để tránh race condition kéo về status cũ ghi đè lên lệnh đổi trạng thái đang bay
      const locData = res?.data?.data?.location;
      if (locData) {
        qc.setQueryData(['helper', 'profile'], (old: any) =>
          old ? { ...old, location: locData } : old,
        );
      }
      qc.invalidateQueries({ queryKey: ['helper', 'public'] });
    },
  });
}

export function useHelperPublicProfile(userId?: string) {
  return useQuery({
    queryKey: ['helper', 'public', userId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/helpers/${userId}/profile`);
      return data.data;
    },
    enabled: !!userId,
  });
}

export function useHelperReviews(helperId?: string) {
  return useQuery({
    queryKey: ['helper', 'reviews', helperId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/reviews/helpers/${helperId}`);
      return data.data;
    },
    enabled: !!helperId,
  });
}

export function useJobReview(jobId?: string) {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['reviews', 'job', jobId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/reviews/jobs/${jobId}`);
      return data.data;
    },
    enabled: Boolean(isAuth && jobId),
  });
}

// ─── Wallet & Payments ─────────────────────────────────────────────────────────

export function useWallet() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['wallet'],
    queryFn: async () => {
      const { data } = await apiClient.get('/payments/wallet');
      return data.data;
    },
    enabled: !!isAuth,
  });
}

export function useTopupWallet() {
  const qc = useQueryClient();
  const { lang } = useTranslation();
  // F6: top-up thành công phải gọi đúng tên ví theo vai trò đang dùng —
  // khách nạp vào "Ví GreenHouse", thợ nạp vào "ví ký quỹ".
  const isHelper = useAuthStore(s => s.user?.active_role) === 'helper';
  return useMutation({
    mutationFn: (dto: { amount: number; payment_method?: string }) =>
      apiClient.post('/payments/wallet/topup', dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['wallet'] });
      qc.invalidateQueries({ queryKey: ['transactions'] });
      // P2-18 & R38: the ONE success toast for top-ups lives here, localized.
      Toast.show({
        type: 'success',
        text1: isHelper
          ? lang === 'en'
            ? 'Top-up added to your escrow wallet'
            : 'Đã nạp tiền vào ví ký quỹ'
          : lang === 'en'
            ? 'Top-up added to your GreenHouse Wallet'
            : 'Đã nạp tiền vào ví GreenHouse',
        text2:
          lang === 'en'
            ? 'Wallet balance updated immediately.'
            : 'Số dư ví đã được cập nhật tức thì.',
      });
    },
  });
}

export function useTransactions(page = 1) {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['transactions', page],
    queryFn: async () => {
      const { data } = await apiClient.get('/payments/transactions', { params: { page } });
      return data.data;
    },
    enabled: !!isAuth,
  });
}

export function usePayJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: { job_id: string; payment_method: string }) =>
      apiClient.post('/payments/pay', dto),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.job_id] });
      qc.invalidateQueries({ queryKey: ['transactions'] });
      qc.invalidateQueries({ queryKey: ['wallet'] });
    },
  });
}

export function useRequestWithdrawal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: {
      amount: number;
      bank_account?: { bank_name: string; account_number: string; account_name: string };
    }) => apiClient.post('/payments/withdraw', dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['wallet'] });
      qc.invalidateQueries({ queryKey: ['transactions'] });
      Toast.show({
        type: 'success',
        text1: 'Yêu cầu rút tiền đã gửi!',
        text2: 'Sẽ được xử lý trong 1-3 ngày làm việc',
      });
    },
    onError: (err: unknown) => {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ??
        'Rút tiền thất bại';
      Toast.show({ type: 'error', text1: msg });
    },
  });
}

// ─── Chat ──────────────────────────────────────────────────────────────────────

export function useConversations() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['conversations'],
    queryFn: async () => {
      const { data } = await apiClient.get('/chat/conversations');
      return data.data;
    },
    // Khách chưa đăng nhập: không gọi API (sẽ 401) và không poll.
    enabled: !!isAuth,
    // Dừng poll và dừng retry ngay lập tức khi phiên hết hạn hoặc gặp lỗi 401
    refetchInterval: query => {
      const err: any = query.state.error;
      if (
        err?.response?.status === 401 ||
        err?.status === 401 ||
        err?.name === 'SessionExpiredError' ||
        err?.isSessionExpired
      ) {
        return false;
      }
      return 10000;
    },
    retry: (failureCount, error: any) => {
      if (
        error?.response?.status === 401 ||
        error?.status === 401 ||
        error?.name === 'SessionExpiredError' ||
        error?.isSessionExpired
      ) {
        return false;
      }
      return failureCount < 2;
    },
  });
}

export function useMessages(conversationId?: string) {
  return useInfiniteQuery({
    queryKey: ['messages', conversationId],
    queryFn: async ({ pageParam = 1 }) => {
      const { data } = await apiClient.get(`/chat/conversations/${conversationId}/messages`, {
        params: { page: pageParam, limit: 30 },
      });
      return data.data;
    },
    initialPageParam: 1,
    // Trang 1 = 30 tin mới nhất, trang sau = 30 tin cũ hơn. Hết khi trang
    // trả về ít hơn limit.
    getNextPageParam: (lastPage, allPages) =>
      Array.isArray(lastPage) && lastPage.length === 30 ? allPages.length + 1 : undefined,
    enabled: !!conversationId,
    // S9: socket rớt thì polling 15s vẫn giữ chat tươi (như useConversations).
    refetchInterval: 15000,
  });
}

export function useSendMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      conversationId,
      content,
      type,
    }: {
      conversationId: string;
      content: string;
      type?: 'text' | 'image';
    }) => apiClient.post(`/chat/conversations/${conversationId}/messages`, { content, type }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['messages', vars.conversationId] });
      qc.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}

export function useMarkConversationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: string) =>
      apiClient.post(`/chat/conversations/${conversationId}/read`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}

// ─── Support live chat (Feature 18 — Hỗ trợ trực tuyến) ───────────────────────
// Admin không có socket room nên phía user dùng polling 4s + invalidate qua
// socket event 'support:message' (xem useSupportSocket trong hooks/use-socket.ts).

export interface SupportConversation {
  _id: string;
  user_id: string;
  status: 'open' | 'closed';
  // B77: đơn liên quan (populated { _id, title, status } hoặc ObjectId string)
  job_id?: string | { _id: string; title?: string; status?: string };
  last_message?: string;
  last_message_at?: string;
  unread_for_admin: number;
  unread_for_user: number;
  created_at: string;
  updated_at: string;
}

export interface SupportMessageItem {
  _id: string;
  conversation_id: string;
  sender_id: { _id: string; full_name?: string; avatar?: string } | string;
  sender_role: 'user' | 'admin';
  content: string;
  type: string;
  created_at: string;
}

export function useMySupportConversation() {
  return useQuery({
    queryKey: ['support', 'mine'],
    queryFn: async () => {
      const { data } = await apiClient.get('/support/conversations/me');
      return data.data as {
        conversation: SupportConversation;
        messages: SupportMessageItem[];
      } | null;
    },
  });
}

export function useEnsureSupportConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (jobId?: string) => {
      const { data } = await apiClient.post(
        '/support/conversations',
        jobId ? { job_id: jobId } : {},
      );
      return data.data as SupportConversation;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support', 'mine'] }),
  });
}

export function useSupportMessages(conversationId?: string) {
  return useQuery({
    queryKey: ['support', 'messages', conversationId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/support/conversations/${conversationId}/messages`, {
        params: { page: 1, limit: 50 },
      });
      return data.data as SupportMessageItem[];
    },
    enabled: !!conversationId,
    refetchInterval: 4000,
  });
}

export function useSendSupportMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, content }: { conversationId: string; content: string }) =>
      apiClient.post(`/support/conversations/${conversationId}/messages`, { content }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['support', 'messages', vars.conversationId] });
      qc.invalidateQueries({ queryKey: ['support', 'mine'] });
    },
  });
}

// B75: Mở lại thread hỗ trợ đã đóng
export function useReopenSupportConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: string) =>
      apiClient.patch(`/support/conversations/${conversationId}/reopen`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['support', 'mine'] });
      qc.invalidateQueries({ queryKey: ['support', 'messages'] });
    },
  });
}

export function useMarkSupportRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: string) =>
      apiClient.patch(`/support/conversations/${conversationId}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['support', 'mine'] }),
  });
}

// ─── Notifications ─────────────────────────────────────────────────────────────

export function useNotifications(unreadOnly = false) {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useInfiniteQuery({
    queryKey: ['notifications', unreadOnly],
    queryFn: async ({ pageParam = 1 }) => {
      const { data } = await apiClient.get('/notifications', {
        params: { unread_only: unreadOnly, page: pageParam, limit: 50 },
      });
      return data.data;
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) =>
      Array.isArray(lastPage) && lastPage.length === 50 ? allPages.length + 1 : undefined,
    // Khách chưa đăng nhập: không gọi API (sẽ 401) và không poll mỗi 30s.
    enabled: !!isAuth,
    refetchInterval: 30000,
  });
}

export function useUnreadCount() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: async () => {
      const { data } = await apiClient.get('/notifications/unread-count');
      return data.data.count as number;
    },
    // Khách chưa đăng nhập: không gọi API (sẽ 401) và không poll mỗi 15s.
    enabled: !!isAuth,
    refetchInterval: 15000,
  });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) =>
      apiClient.patch(`/notifications/${notificationId}/read`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['notifications', 'count'] });
    },
    onError: () => {
      Toast.show({ type: 'error', text1: 'Không thể đánh dấu đã đọc, vui lòng thử lại' });
    },
  });
}

export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.patch('/notifications/read-all'),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['notifications', 'count'] });
    },
    onError: () => {
      Toast.show({ type: 'error', text1: 'Không thể đánh dấu tất cả đã đọc, vui lòng thử lại' });
    },
  });
}

export function useNotificationSettings() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['notifications', 'settings'],
    queryFn: async () => {
      const { data } = await apiClient.get('/notifications/settings');
      return data;
    },
    // Khách chưa đăng nhập: không gọi API (sẽ 401) — như useNotifications.
    enabled: !!isAuth,
  });
}

export function useUpdateNotificationSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      settings: Partial<{
        order_updates: boolean;
        chat_messages: boolean;
        promotions: boolean;
        vouchers: boolean;
        sound: boolean;
        vibration: boolean;
      }>,
    ) => apiClient.patch('/notifications/settings', settings),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications', 'settings'] });
    },
  });
}

// ─── Customer Profile ──────────────────────────────────────────────────────────

export function useCustomerProfile() {
  return useQuery({
    queryKey: ['customer', 'profile'],
    queryFn: async () => {
      const { data } = await apiClient.get('/customers/me/profile');
      return data.data;
    },
  });
}

export function useAddresses() {
  return useQuery({
    queryKey: ['addresses'],
    queryFn: async () => {
      const { data } = await apiClient.get('/customers/me/addresses');
      return data.data;
    },
  });
}

export function useAddAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: unknown) => apiClient.post('/customers/me/addresses', dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['addresses'] });
      Toast.show({ type: 'success', text1: 'Đã thêm địa chỉ' });
    },
  });
}

// ─── AI ────────────────────────────────────────────────────────────────────────

export function useAnalyzeBooking() {
  return useMutation({
    mutationFn: (text: string) => apiClient.post('/ai/booking/analyze', { text }),
  });
}

export function useEstimatePrice() {
  return useMutation({
    mutationFn: (dto: { description: string; service_type?: string }) =>
      apiClient.post('/ai/price/estimate', dto),
  });
}

// ─── Phân tích ảnh sự cố bằng AI Vision (Roadmap Phase 2 — Feature 17) ─────

// B78: lý do AI không phân tích được ảnh (đồng bộ với backend IssuePhotoUnavailableReason)
export type IssuePhotoUnavailableReason =
  'no_api_key' | 'invalid_image' | 'unsupported' | 'provider_error';

export interface IssuePhotoAnalysis {
  available: boolean;
  reason?: IssuePhotoUnavailableReason;
  message?: string;
  detected_issue?: string;
  suggested_service_slug?: string | null;
  suggested_service_name?: string;
  description_draft?: string;
  price_min?: number;
  price_max?: number;
  confidence?: number;
}

export function useAnalyzeIssuePhoto() {
  return useMutation({
    mutationFn: (dto: { image_base64: string; mime_type: string }) =>
      apiClient.post('/ai/analyze-photo', dto),
  });
}

export function useAiSupport() {
  return useMutation({
    mutationFn: (dto: { message: string; history?: { role: string; content: string }[] }) =>
      apiClient.post('/ai/support/chat', dto),
  });
}

// ─── Favorites (Roadmap Phase 1 — Thợ yêu thích) ─────────────────────────────

export interface FavoriteHelperItem {
  _id: string;
  helper_id: string | { _id: string; full_name?: string; phone?: string; avatar?: string };
  helper_profile?: {
    rating?: number;
    total_reviews?: number;
    completed_jobs?: number;
    years_experience?: number;
    verification_status?: string;
    status?: string;
  } | null;
  created_at: string;
}

export function useFavorites() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['favorites'],
    queryFn: async () => {
      const { data } = await apiClient.get('/customers/me/favorites');
      return data.data as FavoriteHelperItem[];
    },
    // Khách chưa đăng nhập: không gọi API (sẽ 401).
    enabled: !!isAuth,
  });
}

export function useAddFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (helperId: string) =>
      apiClient.post('/customers/me/favorites', { helper_id: helperId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['favorites'] });
      Toast.show({ type: 'success', text1: 'Đã thêm vào thợ yêu thích ' });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Không thể thêm thợ yêu thích';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

export function useRemoveFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (helperId: string) => apiClient.delete(`/customers/me/favorites/${helperId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['favorites'] });
      Toast.show({ type: 'success', text1: 'Đã bỏ khỏi danh sách yêu thích' });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Không thể bỏ thợ yêu thích';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

export function useLastCompletedJobWithHelper(helperId?: string) {
  return useQuery({
    queryKey: ['favorites', 'last-job', helperId],
    queryFn: async () => {
      const { data } = await apiClient.get(
        `/customers/me/favorites/${helperId}/last-completed-job`,
      );
      return data.data;
    },
    enabled: !!helperId,
    retry: false,
  });
}

export function useRebookJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      sourceJobId,
      ...dto
    }: {
      sourceJobId: string;
      preferred_date?: string;
      preferred_time_start?: string;
      private_offer?: boolean;
      private_offer_hours?: number;
    }) => apiClient.post(`/jobs/rebook/${sourceJobId}`, dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      Toast.show({
        type: 'success',
        text1: 'Đã đặt lại việc thành công!',
        text2: 'Đơn mới đang ưu tiên cho thợ quen của bạn',
      });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Đặt lại thất bại';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đặt lại thất bại' });
    },
  });
}

// R7 item 3: nút "Gửi lại cho thợ gần đây" trên banner đơn quá giờ hẹn.
export function useRebroadcastJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.post(`/jobs/${jobId}/rebroadcast`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useReleasePrivateOffer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.patch(`/jobs/${jobId}/release-offer`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      Toast.show({
        type: 'success',
        text1: 'Đã mở công khai đơn hàng',
        text2: 'Tất cả thợ gần bạn giờ có thể gửi báo giá',
      });
    },
  });
}

// ─── Recurring Plans (Roadmap Phase 1 — Gói định kỳ) ────────────────────────

export interface RecurringPlanItem {
  _id: string;
  service_id: string | { _id: string; name?: string; icon?: string };
  title: string;
  description: string;
  frequency: 'weekly' | 'monthly';
  weekdays: number[];
  month_days: number[];
  time_start: string;
  time_end?: string;
  duration_hours?: number;
  start_date: string;
  end_date?: string;
  preferred_helper_id?: string | { _id: string; full_name?: string; avatar?: string };
  status: 'active' | 'paused' | 'cancelled';
  skipped_dates: string[];
  next_occurrence_at?: string;
  jobs_generated: number;
  created_at: string;
}

export function useRecurringPlans() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['recurring-plans'],
    queryFn: async () => {
      const { data } = await apiClient.get('/recurring-plans');
      return data.data as RecurringPlanItem[];
    },
    enabled: !!isAuth,
  });
}

export function useRecurringPlanDetail(planId?: string) {
  return useQuery({
    queryKey: ['recurring-plans', planId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/recurring-plans/${planId}`);
      return data.data as { plan: RecurringPlanItem; jobs: any[]; upcoming_dates: string[] };
    },
    enabled: !!planId,
  });
}

export function useCreateRecurringPlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (dto: any) =>
      apiClient.post('/recurring-plans', {
        ...dto,
        photos: await uploadFiles(dto?.photos),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['recurring-plans'] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      Toast.show({
        type: 'success',
        text1: 'Đã tạo gói định kỳ ',
        text2: 'Hệ thống sẽ tự tạo đơn cho từng buổi sắp tới',
      });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Tạo gói định kỳ thất bại';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

function usePlanAction(path: string, successText: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) => apiClient.post(`/recurring-plans/${planId}/${path}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['recurring-plans'] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      Toast.show({ type: 'success', text1: successText });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Thao tác thất bại';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

export function usePauseRecurringPlan() {
  return usePlanAction('pause', 'Đã tạm dừng gói định kỳ');
}

export function useResumeRecurringPlan() {
  return usePlanAction('resume', 'Đã tiếp tục gói định kỳ');
}

export function useSkipNextOccurrence() {
  return usePlanAction('skip-next', 'Đã bỏ qua buổi gần nhất');
}

export function useCancelRecurringPlan() {
  const qc = useQueryClient();
  return useMutation({
    // A102: Hủy gói định kỳ kèm lý do (backend DELETE nhận body { reason }).
    mutationFn: (args: string | { planId: string; reason?: string }) => {
      const planId = typeof args === 'string' ? args : args.planId;
      const reason = typeof args === 'string' ? undefined : args.reason;
      return apiClient.delete(`/recurring-plans/${planId}`, { data: { reason } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['recurring-plans'] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      Toast.show({ type: 'success', text1: 'Đã hủy gói định kỳ' });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Hủy gói thất bại';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

// ─── Monthly Contracts (Feature 08 — Hợp đồng giúp việc theo tháng) ─────────

export type MonthlyContractStatus = 'pending' | 'active' | 'rejected' | 'cancelled' | 'ended';
export type AttendanceStatus = 'checked_in' | 'confirmed' | 'absent' | 'leave';

export interface MonthlyContractItem {
  _id: string;
  customer_id: string | { _id: string; full_name?: string; avatar?: string; phone?: string };
  helper_id: string | { _id: string; full_name?: string; avatar?: string; phone?: string };
  service_id?: string | { _id: string; name?: string; icon?: string };
  title: string;
  monthly_salary: number;
  platform_fee_percent: number;
  address: {
    full_address: string;
    ward?: string;
    district: string;
    city: string;
    location: { type: 'Point'; coordinates: [number, number] };
    notes?: string;
  };
  schedule: { days_of_week: number[]; time_start: string; time_end: string };
  start_date: string;
  end_date?: string;
  status: MonthlyContractStatus;
  responded_at?: string;
  ended_at?: string;
  end_reason?: string;
  created_at: string;
}

export interface AttendanceRecordItem {
  _id: string;
  contract_id: string;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  checkin_at?: string;
  confirmed_at?: string;
  note?: string;
}

export interface LeaveRequestItem {
  _id: string;
  contract_id: string;
  helper_id: string;
  date: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  responded_at?: string;
  created_at: string;
}

export interface SettlementSummary {
  contract_id: string;
  month: string;
  scheduled_days: number;
  confirmed_days: number;
  checked_in_days?: number;
  strictly_confirmed_days?: number;
  leave_days: number;
  absent_days: number;
  gross_amount: number;
  platform_fee: number;
  helper_receives: number;
  status: 'settled' | 'preview';
  settled_at?: string;
  settlement_id?: string;
}

const monthlyErr = (err: any, fallback: string) => {
  const msg = err?.response?.data?.message ?? fallback;
  Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : fallback });
};

export function useMonthlyContracts(as: 'customer' | 'helper') {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['monthly-contracts', 'list', as],
    queryFn: async () => {
      const { data } = await apiClient.get('/monthly-contracts', { params: { as } });
      return data.data as MonthlyContractItem[];
    },
    enabled: !!isAuth,
    staleTime: 30000,
  });
}

export function useMonthlyContract(id?: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ['monthly-contract', id],
    queryFn: async () => {
      const { data } = await apiClient.get(`/monthly-contracts/${id}`);
      return data.data as MonthlyContractItem;
    },
    enabled: Boolean(id),
    staleTime: 30000,
    initialData: () => {
      if (!id) return undefined;
      const cachedCustomer = qc.getQueryData<MonthlyContractItem[]>([
        'monthly-contracts',
        'list',
        'customer',
      ]);
      const foundCust = cachedCustomer?.find(c => c._id === id);
      if (foundCust) return foundCust;
      const cachedHelper = qc.getQueryData<MonthlyContractItem[]>([
        'monthly-contracts',
        'list',
        'helper',
      ]);
      return cachedHelper?.find(c => c._id === id);
    },
  });
}

export function useCreateMonthlyContract() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: any) => apiClient.post('/monthly-contracts', dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['monthly-contracts', 'list'] });
      Toast.show({
        type: 'success',
        text1: 'Đã gửi đề nghị hợp đồng ',
        text2: 'Thợ sẽ nhận được thông báo và phản hồi sớm',
      });
    },
    onError: (err: any) => monthlyErr(err, 'Tạo hợp đồng thất bại'),
  });
}

function useMonthlyContractAction(successText: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, path, body }: { id: string; path: string; body?: any }) =>
      apiClient.patch(`/monthly-contracts/${id}/${path}`, body ?? {}),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['monthly-contracts', 'list'] });
      if (vars.id) qc.invalidateQueries({ queryKey: ['monthly-contract', vars.id] });
      Toast.show({ type: 'success', text1: successText });
    },
    onError: (err: any) => monthlyErr(err, 'Thao tác thất bại'),
  });
}

export function useRespondMonthlyContract() {
  return useMonthlyContractAction('Đã phản hồi hợp đồng');
}

export function useCancelMonthlyContract() {
  return useMonthlyContractAction('Đã hủy hợp đồng');
}

export function useEndMonthlyContract() {
  return useMonthlyContractAction('Đã kết thúc hợp đồng');
}

export function useMonthlyAttendance(id?: string, month?: string) {
  return useQuery({
    queryKey: ['monthly-contract', id, 'attendance', month],
    queryFn: async () => {
      const { data } = await apiClient.get(`/monthly-contracts/${id}/attendance`, {
        params: { month },
      });
      return data.data as {
        contract_id: string;
        month: string;
        scheduled_dates: string[];
        records: AttendanceRecordItem[];
        today: string;
      };
    },
    enabled: Boolean(id && month),
    staleTime: 30000,
  });
}

export function useCheckinMonthly() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.post(`/monthly-contracts/${id}/attendance/checkin`),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['monthly-contract', id] });
      qc.invalidateQueries({ queryKey: ['monthly-contracts', 'list'] });
      Toast.show({ type: 'success', text1: 'Đã điểm danh hôm nay ' });
    },
    onError: (err: any) => monthlyErr(err, 'Điểm danh thất bại'),
  });
}

export function useConfirmAttendance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, date, approve }: { id: string; date: string; approve: boolean }) =>
      apiClient.patch(`/monthly-contracts/${id}/attendance/${date}/confirm`, { approve }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['monthly-contract', vars.id] });
      if (vars.approve) {
        Toast.show({
          type: 'success',
          text1: 'Xác nhận có mặt thành công',
          text2: `Đã xác nhận buổi làm ngày ${vars.date}`,
        });
      } else {
        Toast.show({
          type: 'success',
          text1: 'Đã đánh dấu vắng',
          text2: `Buổi làm ngày ${vars.date}`,
        });
      }
    },
    onError: (err: any) => monthlyErr(err, 'Cập nhật điểm danh thất bại'),
  });
}

export function useMonthlyLeaveRequests(id?: string, enabled = true) {
  return useQuery({
    queryKey: ['monthly-contract', id, 'leave-requests'],
    queryFn: async () => {
      const { data } = await apiClient.get(`/monthly-contracts/${id}/leave-requests`);
      return data.data as LeaveRequestItem[];
    },
    enabled: Boolean(id && enabled),
    staleTime: 30000,
  });
}

export function useRequestLeave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, date, reason }: { id: string; date: string; reason: string }) =>
      apiClient.post(`/monthly-contracts/${id}/leave-requests`, { date, reason }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['monthly-contract', vars.id, 'leave-requests'] });
      Toast.show({ type: 'success', text1: 'Đã gửi đơn xin nghỉ ' });
    },
    onError: (err: any) => monthlyErr(err, 'Gửi đơn xin nghỉ thất bại'),
  });
}

export function useRespondLeave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, leaveId, approve }: { id: string; leaveId: string; approve: boolean }) =>
      apiClient.patch(`/monthly-contracts/${id}/leave-requests/${leaveId}/respond`, { approve }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['monthly-contract', vars.id, 'leave-requests'] });
      qc.invalidateQueries({ queryKey: ['monthly-contract', vars.id, 'attendance'] });
      Toast.show({ type: 'success', text1: 'Đã xử lý đơn xin nghỉ' });
    },
    onError: (err: any) => monthlyErr(err, 'Xử lý đơn xin nghỉ thất bại'),
  });
}

export function useMonthlySettlement(id?: string, month?: string) {
  return useQuery({
    queryKey: ['monthly-contract', id, 'settlement', month],
    queryFn: async () => {
      const { data } = await apiClient.get(`/monthly-contracts/${id}/settlement`, {
        params: { month },
      });
      return data.data as SettlementSummary;
    },
    enabled: Boolean(id && month),
    staleTime: 30000,
  });
}

export function useSettleMonth() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      month,
      payment_mode,
    }: {
      id: string;
      month: string;
      payment_mode?: 'wallet' | 'cash_direct';
    }) => apiClient.post(`/monthly-contracts/${id}/settlement/settle`, { month, payment_mode }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['monthly-contract', vars.id, 'settlement'] });
      qc.invalidateQueries({ queryKey: ['monthly-contract', vars.id] });
      qc.invalidateQueries({ queryKey: ['monthly-contracts', 'list'] });
      qc.invalidateQueries({ queryKey: ['wallet'] });
      if (vars.payment_mode === 'cash_direct') {
        Toast.show({
          type: 'success',
          text1: 'Chốt lương tháng thành công',
          text2: 'Đã ghi nhận công (trả ngoài hệ thống, cộng 0₫ vào ví)',
        });
      } else {
        Toast.show({
          type: 'success',
          text1: 'Chốt lương tháng thành công',
          text2: 'Tiền đã được trừ ví khách và cộng vào ví thợ',
        });
      }
    },
    onError: (err: any) => monthlyErr(err, 'Chốt lương thất bại'),
  });
}

// ─── Insurance Claims (Feature 10 — Yêu cầu bồi thường bảo hiểm) ─────────────

export type InsuranceClaimStatus = 'submitted' | 'under_review' | 'approved' | 'paid' | 'rejected';

export interface InsuranceClaimItem {
  _id: string;
  job_id: string | { _id: string; title?: string; status?: string };
  customer_id: string;
  helper_id?: string;
  description: string;
  photos: string[];
  requested_amount?: number;
  approved_amount: number;
  status: InsuranceClaimStatus;
  reject_reason?: string;
  payout_transaction_id?: string;
  timeline: {
    status: InsuranceClaimStatus;
    note?: string;
    actor_id: string;
    actor_role: string;
    at: string;
  }[];
  created_at: string;
  updated_at: string;
}

export function useCreateClaim() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (dto: {
      job_id: string;
      description: string;
      photos?: string[];
      requested_amount?: number;
    }) => {
      const uploaded = await uploadFiles(dto.photos);
      return apiClient.post('/claims', { ...dto, photos: uploaded });
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['claims'] });
      qc.invalidateQueries({ queryKey: ['claim-for-job', vars.job_id] });
      qc.invalidateQueries({ queryKey: ['job', vars.job_id] });
      Toast.show({
        type: 'success',
        text1: 'Đã gửi yêu cầu bồi thường ',
        text2: 'Đội ngũ Green House sẽ xem xét và phản hồi sớm nhất',
      });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Gửi yêu cầu thất bại';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

export function useMyClaims() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['claims', 'mine'],
    queryFn: async () => {
      const { data } = await apiClient.get('/claims/mine');
      return data.data as InsuranceClaimItem[];
    },
    enabled: !!isAuth,
  });
}

export function useClaimForJob(jobId?: string) {
  return useQuery({
    queryKey: ['claim-for-job', jobId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/claims/job/${jobId}`);
      return (data.data ?? null) as InsuranceClaimItem | null;
    },
    enabled: !!jobId,
    retry: false,
  });
}

// ─── Vouchers (Roadmap Phase 1 — Mã giảm giá) ────────────────────────────────

export interface VoucherPreview {
  code: string;
  discount_type: 'percent' | 'fixed';
  discount_value: number;
  max_discount_amount?: number;
  min_order_amount: number;
  discount_amount: number;
  final_amount: number;
}

export function useValidateVoucher() {
  return useMutation({
    mutationFn: async (dto: { code: string; amount?: number }) => {
      const { data } = await apiClient.post('/vouchers/validate', dto);
      return data.data as VoucherPreview;
    },
  });
}

export function useApplyVoucherToJob() {
  const qc = useQueryClient();
  const { lang } = useTranslation();
  return useMutation({
    mutationFn: ({ jobId, code }: { jobId: string; code: string }) =>
      apiClient.post(`/vouchers/jobs/${jobId}/apply`, { code }),
    onSuccess: (res, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['loyalty'] });
      Toast.show({ type: 'success', text1: 'Đã áp mã giảm giá ' });
      // P1-24: attaching a voucher clears a previously-applied points
      // snapshot (it was capped without this voucher) — say so, so the
      // customer knows to re-apply points under the new cap.
      if ((res as any)?.data?.data?.loyalty_points_cleared) {
        Toast.show({
          type: 'info',
          text1:
            lang === 'en'
              ? 'Loyalty points were removed — the voucher changes the discount cap. Please apply your points again.'
              : 'Đã gỡ điểm đã áp — voucher làm đổi mức cap. Vui lòng áp lại điểm.',
        });
      }
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Không áp được mã giảm giá';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

export function useDetachVoucherFromJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.delete(`/vouchers/jobs/${jobId}`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      Toast.show({ type: 'success', text1: 'Đã gỡ mã giảm giá' });
    },
  });
}

export function useMyVouchers() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  const qc = useQueryClient();
  return useQuery({
    queryKey: ['vouchers', 'my', isAuth],
    queryFn: async () => {
      if (!isAuth) {
        try {
          const resActive = await apiClient.get('/vouchers/active');
          return (resActive.data?.data ?? resActive.data ?? []) as any[];
        } catch {
          return [];
        }
      }
      try {
        const res = await apiClient.get('/vouchers/my');
        const list = (res.data?.data ?? res.data ?? []) as any[];
        // P1-23: danh sách trống của user đã đăng nhập là hợp lệ (đã dùng
        // hết) — KHÔNG fallback sang voucher public, nếu không user sẽ thấy
        // lại mã đã dùng hết và chỉ fail ở lúc validate/apply.
        return list;
      } catch (err) {
        const prev = qc.getQueryData<any[]>(['vouchers', 'my', true]);
        if (Array.isArray(prev) && prev.length > 0 && isNetworkError(err)) {
          return prev;
        }
        throw err;
      }
    },
    staleTime: 30_000,
  });
}

export function useNearbyHelpers(
  coords?: { latitude: number; longitude: number } | null,
  radius = 20,
) {
  return useQuery({
    queryKey: ['helpers', 'nearby', coords?.latitude, coords?.longitude, radius],
    queryFn: async () => {
      if (!coords?.latitude || !coords?.longitude) return [];
      const res = await apiClient.get('/helpers/nearby', {
        params: {
          lat: coords.latitude,
          lng: coords.longitude,
          radius,
        },
      });
      return (res.data?.data ?? res.data ?? []) as any[];
    },
    enabled: !!coords?.latitude && !!coords?.longitude,
    staleTime: 30_000,
  });
}

// ─── Voice Calls (Roadmap Phase 1 — Gọi thoại che số) ───────────────────────

export interface CallConfig {
  enabled: boolean;
  provider: string | null;
  message?: string;
}

export interface CallSessionInit {
  session_id: string;
  provider: string;
  token: string;
  token_expires_at: string;
  room_id: string;
  partner_id: string;
  my_user_id: string;
}

export function useCallConfig() {
  return useQuery({
    queryKey: ['call-config'],
    queryFn: async () => {
      const { data } = await apiClient.get('/calls/config');
      return data.data as CallConfig;
    },
    staleTime: 60_000,
    retry: false,
  });
}

export function useInitiateCall() {
  return useMutation({
    mutationFn: async (jobId: string) => {
      const { data } = await apiClient.post('/calls/token', { job_id: jobId });
      return data.data as CallSessionInit;
    },
  });
}

export function useEndCall() {
  return useMutation({
    mutationFn: ({ sessionId, reason }: { sessionId: string; reason?: string }) =>
      apiClient.post(`/calls/sessions/${sessionId}/end`, { reason }),
  });
}

export interface CallJoinToken extends CallSessionInit {
  job_id: string;
}

export function useJoinCallToken() {
  return useMutation({
    mutationFn: async (sessionId: string) => {
      const { data } = await apiClient.post(`/calls/sessions/${sessionId}/join-token`);
      return data.data as CallJoinToken;
    },
  });
}

// Đánh dấu cuộc gọi đã được trả lời — chỉ gọi khi media/signaling thật sự
// connected (onConnected), không phải lúc fetch token (fix Bug 5).
export function useMarkCallAnswered() {
  return useMutation({
    mutationFn: async (sessionId: string) => {
      const { data } = await apiClient.post(`/calls/sessions/${sessionId}/answered`);
      return data.data as { session_id: string; status: string; answered_at?: string };
    },
  });
}

// ─── Team Jobs (Roadmap Phase 1 — Đơn nhóm) ──────────────────────────────────

export interface TeamInvitation {
  job_id: string;
  title: string;
  status: string;
  address_text?: string;
  scheduled_start?: string;
  helpers_needed: number;
  split_percent: number;
  invited_at?: string;
  lead_id?: string | null;
  customer_id: string;
}

export interface TeamCandidate {
  helper_id: string;
  full_name: string;
  avatar?: string | null;
  rating: number;
  total_reviews: number;
  completed_jobs: number;
  skills: string[];
}

export function useTeamInvitations(enabled = true) {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['team-invitations'],
    queryFn: async () => {
      const { data } = await apiClient.get('/jobs/team/invitations');
      return data.data as TeamInvitation[];
    },
    enabled: Boolean(isAuth && enabled),
    refetchInterval: 30_000,
  });
}

export function useTeamCandidates(jobId?: string, enabled = true) {
  return useQuery({
    queryKey: ['team-candidates', jobId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/jobs/${jobId}/team/candidates`);
      return data.data as TeamCandidate[];
    },
    enabled: !!jobId && enabled,
  });
}

export function useInviteTeamMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      jobId,
      helper_id,
      split_percent,
    }: {
      jobId: string;
      helper_id: string;
      split_percent: number;
    }) => apiClient.post(`/jobs/${jobId}/team/invite`, { helper_id, split_percent }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['team-candidates', vars.jobId] });
      Toast.show({ type: 'success', text1: 'Đã gửi lời mời vào nhóm' });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Không gửi được lời mời';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

export function useRespondTeamInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, action }: { jobId: string; action: 'accept' | 'decline' }) =>
      apiClient.patch(`/jobs/${jobId}/team/respond`, { action }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['team-invitations'] });
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      qc.invalidateQueries({ queryKey: ['helper-jobs'] });
      Toast.show({
        type: 'success',
        text1: vars.action === 'accept' ? 'Đã nhận lời vào nhóm ' : 'Đã từ chối lời mời',
      });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Không phản hồi được lời mời';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

// ─── Dispute Cases (Roadmap Phase 1 — Hồ sơ tranh chấp) ─────────────────────

export interface DisputeTimelineEntry {
  kind:
    'opened' | 'evidence' | 'note' | 'admin_message' | 'resolution' | 'appeal' | 'appeal_resolved';
  actor_id: string;
  actor_role: string;
  text?: string;
  photos: string[];
  created_at: string;
}

export interface DisputeCaseData {
  _id: string;
  job_id: string;
  customer_id: string;
  helper_id?: string;
  opened_by: string;
  opened_by_role: string;
  status: 'open' | 'resolved' | 'appealed';
  reason: string;
  timeline: DisputeTimelineEntry[];
  resolution?: {
    action: 'refund_full' | 'refund_partial' | 'release_to_helper';
    refund_amount?: number;
    helper_payout?: number;
    admin_note?: string;
    resolved_at?: string;
  };
  resolved_at?: string;
  appeal_deadline?: string;
  appeal?: { by: string; by_role: string; reason: string; created_at: string };
  can_appeal: boolean;
  appeal_window_hours: number;
  created_at: string;
}

export function useDisputeCase(jobId?: string) {
  return useQuery({
    queryKey: ['dispute', jobId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/disputes/job/${jobId}`);
      return data.data as DisputeCaseData;
    },
    enabled: !!jobId,
    retry: false,
  });
}

export function useAddDisputeEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      jobId,
      text,
      photos,
    }: {
      jobId: string;
      text?: string;
      photos?: string[];
    }) => {
      const uploaded = await uploadFiles(photos);
      return apiClient.post(`/disputes/job/${jobId}/entries`, { text, photos: uploaded });
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['dispute', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      Toast.show({ type: 'success', text1: 'Đã bổ sung vào hồ sơ tranh chấp' });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Không gửi được';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

export function useAppealDispute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, reason }: { jobId: string; reason: string }) =>
      apiClient.post(`/disputes/job/${jobId}/appeal`, { reason }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['dispute', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      Toast.show({
        type: 'success',
        text1: 'Đã gửi kháng cáo',
        text2: 'Admin sẽ xem xét lại hồ sơ và phản hồi sớm nhất',
      });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Kháng cáo thất bại';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

// ─── Reviews ───────────────────────────────────────────────────────────────────

export function useCreateReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: {
      job_id: string;
      helper_id: string;
      rating: number;
      comment?: string;
      tags?: string[];
    }) => apiClient.post('/reviews', dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['jobs'] });
      Toast.show({ type: 'success', text1: 'Đánh giá thành công!' });
    },
  });
}

export function useDeleteAccount() {
  return useMutation({
    mutationFn: (dto: { password: string }) => apiClient.delete('/auth/me', { data: dto }),
  });
}

export function useReplyReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reply }: { id: string; reply: string }) =>
      apiClient.patch(`/reviews/${id}/reply`, { reply }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['helper', 'reviews'] });
      Toast.show({ type: 'success', text1: 'Đã gửi phản hồi đánh giá!' });
    },
  });
}

// B71: Thợ kháng nghị đánh giá (ghi lý do, gửi admin)
export function useAppealReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ reviewId, reason }: { reviewId: string; reason: string }) =>
      apiClient.post(`/reviews/${reviewId}/appeal`, { reason }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reviews'] });
      Toast.show({ type: 'success', text1: 'Đã gửi kháng nghị cho quản trị viên' });
    },
  });
}

// ─── Loyalty (Feature 12 — Điểm thành viên & hạng khách) ─────────────────────

export interface LoyaltyAccount {
  user_id: string;
  points_balance: number;
  lifetime_points: number;
  tier: 'regular' | 'silver' | 'gold';
  tier_label: string;
  next_tier_at: number | null;
  points_to_next_tier: number;
  redemption_cap_percent: number;
  earn_vnd_per_point: number;
  point_value_vnd: number;
  min_redeem_points: number;
}

export interface LoyaltyTransactionItem {
  _id: string;
  type: 'earn' | 'redeem' | 'adjust';
  points: number;
  job_id?: string;
  balance_after: number;
  note?: string;
  created_at: string;
}

export function useLoyaltyAccount() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['loyalty', 'me'],
    enabled: !!isAuth,
    staleTime: 30000,
    queryFn: async () => {
      const { data } = await apiClient.get('/loyalty/me');
      return data.data as LoyaltyAccount;
    },
  });
}

export function useLoyaltyHistory(page = 1, limit = 30) {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['loyalty', 'history', page, limit],
    enabled: !!isAuth,
    staleTime: 30000,
    queryFn: async () => {
      const { data } = await apiClient.get('/loyalty/me/history', { params: { page, limit } });
      return data.data as {
        transactions: LoyaltyTransactionItem[];
        total: number;
        page: number;
        limit: number;
        total_pages: number;
      };
    },
  });
}

export function useApplyLoyaltyPoints() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, points }: { jobId: string; points: number }) =>
      apiClient.post('/loyalty/apply', { job_id: jobId, points }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['job', vars.jobId] });
      qc.invalidateQueries({ queryKey: ['loyalty'] });
      Toast.show({ type: 'success', text1: 'Đã áp dụng điểm thành viên ' });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Không áp dụng được điểm';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

export function useRemoveLoyaltyPoints() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => apiClient.delete(`/loyalty/apply/${jobId}`),
    onSuccess: (_, jobId) => {
      qc.invalidateQueries({ queryKey: ['job', jobId] });
      qc.invalidateQueries({ queryKey: ['loyalty'] });
      Toast.show({ type: 'success', text1: 'Đã gỡ điểm khỏi đơn' });
    },
  });
}

// ─── Helper Availability (Feature 13 — Lịch làm việc của thợ) ────────────────

export interface HelperAvailability {
  enabled: boolean;
  days_of_week: number[];
  start_time: string;
  end_time: string;
  blocked_dates: string[];
}

export function useMyAvailability() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['helpers', 'me', 'availability'],
    queryFn: async () => {
      const { data } = await apiClient.get('/helpers/me/availability');
      return data.data as HelperAvailability;
    },
    enabled: !!isAuth,
  });
}

export function useUpdateAvailability() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: HelperAvailability) => apiClient.patch('/helpers/me/availability', dto),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['helpers', 'me', 'availability'] });
      qc.invalidateQueries({ queryKey: ['jobs'] });
      Toast.show({ type: 'success', text1: 'Đã lưu lịch làm việc ' });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Không lưu được lịch làm việc';
      Toast.show({
        type: 'error',
        text1: Array.isArray(msg) ? msg[0] : typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra',
      });
    },
  });
}

// ─── Earnings Report (Feature 14 — Báo cáo thu nhập thợ) ─────────────────────

export interface EarningsReport {
  week: {
    days: { date: string; amount: number }[];
    total: number;
    prev_week_total: number;
    change_percent: number | null;
  };
  month: {
    total: number;
    jobs_earning_count: number;
    prev_month_total: number;
    change_percent: number | null;
    by_week: { week: number; amount: number }[];
  };
  goal: {
    monthly_goal: number;
    earned_this_month: number;
    progress_percent: number;
  };
}

export function useEarningsReport() {
  const isAuth = useAuthStore(s => s.isAuthenticated);
  return useQuery({
    queryKey: ['payments', 'earnings-report'],
    queryFn: async () => {
      const { data } = await apiClient.get('/payments/me/earnings-report');
      return (data?.data ?? data) as EarningsReport;
    },
    enabled: !!isAuth,
    staleTime: 30000,
  });
}

export function useSetIncomeGoal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (amount: number) => apiClient.patch('/helpers/me/income-goal', { amount }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payments', 'earnings-report'] });
      qc.invalidateQueries({ queryKey: ['helper', 'profile'] });
      Toast.show({ type: 'success', text1: 'Đã đặt mục tiêu thu nhập ' });
    },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? 'Không đặt được mục tiêu';
      Toast.show({ type: 'error', text1: typeof msg === 'string' ? msg : 'Đã có lỗi xảy ra' });
    },
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// SOS Backup — thợ không thể tiếp tục đơn → khách đồng ý mới tìm người thay
// (ghép cặp Hungarian phía server). Xem modules/sos-backup phía API.
// ═══════════════════════════════════════════════════════════════════════════

const sosErrorToast = (err: any, fallback: string) => {
  const msg = err?.response?.data?.message;
  Toast.show({
    type: 'error',
    text1: typeof msg === 'string' ? msg : fallback,
  });
};

export function useCreateSosBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { jobId: string; reason: string; note?: string; photo_urls?: string[] }) =>
      apiClient.post(`/sos-backup/jobs/${args.jobId}`, {
        reason: args.reason,
        note: args.note,
        photo_urls: args.photo_urls?.length ? args.photo_urls : undefined,
      }),
    onSuccess: (_res, args) => {
      qc.invalidateQueries({ queryKey: ['sos-backup', 'by-job', args.jobId] });
      Toast.show({
        type: 'success',
        text1: 'Đã gửi yêu cầu SOS',
        text2: 'Đang chờ khách hàng xác nhận đổi người hoặc hủy đơn',
      });
    },
    onError: (err: any) => sosErrorToast(err, 'Không gửi được yêu cầu SOS'),
  });
}

export function useCancelSosBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: { sosId: string; jobId: string }) =>
      apiClient.post(`/sos-backup/${args.sosId}/cancel`),
    onSuccess: (_res, args) => {
      qc.invalidateQueries({ queryKey: ['sos-backup', 'by-job', args.jobId] });
      Toast.show({ type: 'success', text1: 'Đã thu hồi yêu cầu SOS' });
    },
    onError: (err: any) => sosErrorToast(err, 'Không thu hồi được yêu cầu SOS'),
  });
}

export function useAcceptSosBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sosId: string) => apiClient.post(`/sos-backup/${sosId}/accept`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['jobs'] });
      qc.invalidateQueries({ queryKey: ['job'] });
    },
  });
}

// B105: từ chối lời mời SOS kèm lý do (qua màn xác nhận)
export function useDeclineSosBackup() {
  return useMutation({
    mutationFn: ({ sosId, reason }: { sosId: string; reason?: string }) =>
      apiClient.post(`/sos-backup/${sosId}/decline`, reason ? { reason } : {}),
  });
}

export function useCustomerSosDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: {
      sosId: string;
      jobId: string;
      decision: 'accept_replacement' | 'cancel_job';
    }) =>
      apiClient.post(`/sos-backup/${args.sosId}/customer-decision`, {
        decision: args.decision,
      }),
    onSuccess: (_res, args) => {
      qc.invalidateQueries({ queryKey: ['job', args.jobId] });
      qc.invalidateQueries({ queryKey: ['jobs', 'my'] });
      qc.invalidateQueries({ queryKey: ['sos-backup', 'by-job', args.jobId] });
      Toast.show({
        type: 'success',
        text1:
          args.decision === 'accept_replacement'
            ? 'Đã đồng ý đổi người — đang tìm thợ thay thế'
            : 'Đã hủy đơn — tiền sẽ hoàn 100% vào ví của bạn',
      });
    },
    onError: (err: any) => sosErrorToast(err, 'Không gửi được quyết định'),
  });
}

/** Trạng thái SOS đang hoạt động của 1 đơn (cả 2 phía) — poll nhẹ để đồng bộ UI */
export function useSosBackupByJob(jobId?: string, refetchIntervalMs = 15000) {
  return useQuery({
    queryKey: ['sos-backup', 'by-job', jobId],
    queryFn: async () => {
      const { data } = await apiClient.get(`/sos-backup/by-job/${jobId}`);
      return data.data as { sos: any | null; sos_list?: any[] };
    },
    enabled: !!jobId,
    refetchInterval: refetchIntervalMs,
  });
}
