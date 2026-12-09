// utils/job-status-badge.ts — R18: nhãn trạng thái cho chip JobStatusBadge
import { translate } from '../services/i18n';

export const JOB_STATUS_CONFIG: Record<
  string,
  { label: string; color: string; textColor: string; borderColor?: string }
> = {
  draft: { label: 'Bản nháp', color: '#F1F2EE', textColor: '#525C69', borderColor: '#E5E7E1' },
  open: { label: 'Đang tìm thợ', color: '#F0FDFA', textColor: '#0F766E', borderColor: '#99F6E4' },
  receiving_quotes: {
    label: 'Có báo giá',
    color: '#F0FDFA',
    textColor: '#115E59',
    borderColor: '#99F6E4',
  },
  quote_selected: {
    label: 'Chờ thợ xác nhận',
    color: '#FFFBEB',
    textColor: '#92400E',
    borderColor: '#FDE68A',
  },
  confirmed: {
    label: 'Đã nhận đơn',
    color: '#ECFDF5',
    textColor: '#15803D',
    borderColor: '#BBF7D0',
  },
  helper_on_the_way: {
    label: 'Đang di chuyển',
    color: '#FFFBEB',
    textColor: '#B45309',
    borderColor: '#FDE68A',
  },
  helper_arrived: {
    label: 'Đã đến nơi',
    color: '#ECFDF5',
    textColor: '#14532D',
    borderColor: '#86EFAC',
  },
  in_progress: {
    label: 'Đang thực hiện',
    color: '#F0FDF4',
    textColor: '#15803D',
    borderColor: '#BBF7D0',
  },
  pending_review: {
    label: 'Chờ nghiệm thu',
    color: '#F0FDFA',
    textColor: '#0F766E',
    borderColor: '#99F6E4',
  },
  completed: {
    label: 'Hoàn tất',
    color: '#ECFDF5',
    textColor: '#166534',
    borderColor: '#BBF7D0',
  },
  cancelled: {
    label: 'Đã hủy',
    color: '#FEF2F2',
    textColor: '#991B1B',
    borderColor: '#FECACA',
  },
  disputed: {
    label: 'Đang tranh chấp',
    color: '#FEF2F2',
    textColor: '#991B1B',
    borderColor: '#FECACA',
  },
  refunded: {
    label: 'Đã hoàn tiền',
    color: '#F1F2EE',
    textColor: '#374151',
    borderColor: '#D0D4CA',
  },
  expired: { label: 'Hết hạn', color: '#F1F2EE', textColor: '#525C69', borderColor: '#E5E7E1' },
};

export function jobStatusBadgeLabel(
  status: string,
  role: 'customer' | 'helper' = 'customer',
  lang: 'vi' | 'en' = 'vi',
): string {
  const normalized = (status ?? '').toLowerCase().trim();
  const config = JOB_STATUS_CONFIG[normalized] ?? { label: status };

  if (role === 'helper') {
    if (normalized === 'open' || normalized === 'receiving_quotes' || normalized === 'new') {
      return lang === 'en' ? 'New' : translate(lang, 'helper_jobs_tab_available') || 'Đơn mới';
    }
    if (normalized === 'completed') {
      return lang === 'en' ? 'Completed' : 'Đã hoàn thành';
    }
  }

  const translated = translate(lang, `status_${normalized}`);
  return translated === `status_${normalized}` ? config.label : translated;
}
