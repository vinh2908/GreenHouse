import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  DEFAULT_WARRANTY_DAYS,
  OFFICIAL_CONTACT_EMAIL,
  OFFICIAL_CONTACT_PHONE,
  OTP_EXPIRY_SECONDS,
  PLATFORM_FEE_BY_SERVICE,
  RATE_LIMIT_MAX,
} from '@homemate/constants';
import {
  FREE_DISTANCE_KM,
  KM_SURCHARGE_RATE_VND,
  MIN_TOTAL_PRICE_VND,
  TIER_CONFIG,
} from '../jobs/utils/formula-pricing';
import { AdminAuditLog, AdminAuditLogDocument } from './schemas/admin-audit-log.schema';
import { AdminSetting, AdminSettingDocument } from './schemas/admin-setting.schema';

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|api_key|apikey|otp|authorization|cookie|private_key/i;

export interface AdminActor {
  sub?: string;
  userId?: string;
  phone?: string;
  full_name?: string;
  admin_access_level?: 'full' | 'read_only';
}

export interface RecordAuditInput {
  actor?: AdminActor | null;
  action: string;
  targetType: string;
  targetId?: string;
  targetLabel?: string;
  beforeSummary?: Record<string, unknown> | null;
  afterSummary?: Record<string, unknown> | null;
  note?: string;
}

export function sanitizeAuditPayload(input: unknown, depth = 0): any {
  if (input === null || input === undefined) return null;
  if (depth > 3) return '[truncated]';
  if (input instanceof Date) return input.toISOString();
  if (input instanceof Types.ObjectId) return String(input);
  if (Array.isArray(input)) {
    return input.slice(0, 25).map(item => sanitizeAuditPayload(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) continue;
      out[key] = sanitizeAuditPayload(value, depth + 1);
    }
    return out;
  }
  return input;
}

export function escapeRegexSafe(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parse `from` / `to` query parameters in Asia/Ho_Chi_Minh (+07:00) timezone.
 * Date-only values (`YYYY-MM-DD`) become start/end of that VN calendar day.
 */
export function parseVnDateRange(from?: string, to?: string): { fromDate?: Date; toDate?: Date } {
  const result: { fromDate?: Date; toDate?: Date } = {};

  if (from?.trim()) {
    const raw = from.trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00+07:00`) : new Date(raw);
    if (Number.isNaN(d.getTime())) {
      throw new BadRequestException('Tham số ngày bắt đầu (from) không hợp lệ');
    }
    result.fromDate = d;
  }

  if (to?.trim()) {
    const raw = to.trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? new Date(`${raw}T23:59:59.999+07:00`)
      : new Date(raw);
    if (Number.isNaN(d.getTime())) {
      throw new BadRequestException('Tham số ngày kết thúc (to) không hợp lệ');
    }
    result.toDate = d;
  }

  if (result.fromDate && result.toDate && result.fromDate > result.toDate) {
    throw new BadRequestException('Ngày bắt đầu không được lớn hơn ngày kết thúc');
  }

  return result;
}

export function formatVnCsvDateTime(value?: Date | string | null): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(d);
}

export function toCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let text = String(raw).replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildUtf8BomCsv(headers: string[], rows: unknown[][]): Buffer {
  const lines = [
    headers.map(h => toCsvCell(h)).join(','),
    ...rows.map(row => row.map(cell => toCsvCell(cell)).join(',')),
  ];
  return Buffer.from(`\uFEFF${lines.join('\r\n')}`, 'utf8');
}

export const DEFAULT_CSV_EXPORT_LIMIT = 5000;

@Injectable()
export class AdminAuditService {
  private readonly logger = new Logger(AdminAuditService.name);

  constructor(
    @InjectModel(AdminAuditLog.name)
    private readonly auditModel: Model<AdminAuditLogDocument>,
    @InjectModel(AdminSetting.name)
    private readonly settingModel: Model<AdminSettingDocument>,
  ) {}

  async record(input: RecordAuditInput): Promise<void> {
    try {
      const actorId = input.actor?.sub ?? input.actor?.userId;
      await this.auditModel.create({
        ...(actorId && Types.ObjectId.isValid(actorId)
          ? { admin_id: new Types.ObjectId(actorId) }
          : {}),
        admin_name: input.actor?.full_name || 'Quản trị viên',
        admin_phone: input.actor?.phone || '',
        action: input.action,
        target_type: input.targetType,
        target_id: input.targetId ?? '',
        target_label: input.targetLabel ?? '',
        before_summary: sanitizeAuditPayload(input.beforeSummary ?? null),
        after_summary: sanitizeAuditPayload(input.afterSummary ?? null),
        ...(input.note ? { note: input.note } : {}),
      });
    } catch (err) {
      this.logger.warn(
        `Failed to write admin audit log (${input.action}): ${(err as Error)?.message ?? err}`,
      );
    }
  }

  async queryLogs(params: {
    search?: string;
    action?: string;
    targetType?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 20));
    const query: Record<string, unknown> = {};

    if (params.action?.trim()) {
      query['action'] = params.action.trim();
    }
    if (params.targetType?.trim()) {
      query['target_type'] = params.targetType.trim();
    }
    const { fromDate, toDate } = parseVnDateRange(params.from, params.to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }
    if (params.search?.trim()) {
      const safe = escapeRegexSafe(params.search.trim());
      query['$or'] = [
        { admin_name: { $regex: safe, $options: 'i' } },
        { admin_phone: { $regex: safe, $options: 'i' } },
        { action: { $regex: safe, $options: 'i' } },
        { target_id: { $regex: safe, $options: 'i' } },
        { target_label: { $regex: safe, $options: 'i' } },
        { note: { $regex: safe, $options: 'i' } },
      ];
    }

    const skip = (page - 1) * limit;
    const [logs, total] = await Promise.all([
      this.auditModel.find(query).sort({ created_at: -1 }).skip(skip).limit(limit).lean().exec(),
      this.auditModel.countDocuments(query).exec(),
    ]);

    return {
      logs,
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    };
  }

  async getMaxCsvExportRows(): Promise<number> {
    const doc = await this.settingModel
      .findById('default')
      .lean()
      .exec()
      .catch(() => null);
    const val = Number((doc as any)?.max_csv_export_rows);
    return Number.isFinite(val) && val >= 500 && val <= 20000 ? val : DEFAULT_CSV_EXPORT_LIMIT;
  }

  async getSettings() {
    let stored = await this.settingModel
      .findById('default')
      .lean()
      .exec()
      .catch(() => null);
    if (!stored) {
      stored = {
        _id: 'default',
        max_csv_export_rows: DEFAULT_CSV_EXPORT_LIMIT,
        support_phone_note: OFFICIAL_CONTACT_PHONE,
        support_email_note: OFFICIAL_CONTACT_EMAIL,
        maintenance_banner: '',
      } as any;
    }

    return {
      editable: {
        max_csv_export_rows:
          Number((stored as any)?.max_csv_export_rows) || DEFAULT_CSV_EXPORT_LIMIT,
        support_phone_note: (stored as any)?.support_phone_note ?? OFFICIAL_CONTACT_PHONE,
        support_email_note: (stored as any)?.support_email_note ?? OFFICIAL_CONTACT_EMAIL,
        maintenance_banner: (stored as any)?.maintenance_banner ?? '',
        updated_at: (stored as any)?.updated_at ?? null,
      },
      readonly_runtime: {
        pricing_and_fees: [
          {
            key: 'default_platform_fee_percent',
            label: 'Phí nền tảng mặc định',
            value: `${Math.round(PLATFORM_FEE_BY_SERVICE.default * 100)}%`,
            editable: false,
            note: 'Ghi cứng trong packages/constants (PLATFORM_FEE_BY_SERVICE.default). Phí riêng từng dịch vụ có thể sửa tại mục Dịch vụ & Phí.',
          },
          {
            key: 'tier_multipliers',
            label: 'Hệ số hạng thợ (Thường / Plus / Premium)',
            value: `×${TIER_CONFIG.standard.multiplier.toFixed(2)} / ×${TIER_CONFIG.plus.multiplier.toFixed(2)} (≥60đ) / ×${TIER_CONFIG.premium.multiplier.toFixed(2)} (≥80đ)`,
            editable: false,
            note: 'Ghi cứng trong formula-pricing.ts để đảm bảo công thức tính giá R44 ổn định.',
          },
          {
            key: 'distance_surcharge',
            label: 'Phụ thu khoảng cách',
            value: `Miễn phí ${FREE_DISTANCE_KM} km đầu, sau đó ${KM_SURCHARGE_RATE_VND.toLocaleString('vi-VN')} ₫/km (đơn tối thiểu ${MIN_TOTAL_PRICE_VND.toLocaleString('vi-VN')} ₫)`,
            editable: false,
            note: 'Ghi cứng trong formula-pricing.ts.',
          },
          {
            key: 'default_warranty_days',
            label: 'Thời hạn bảo hành dịch vụ mặc định',
            value: `${DEFAULT_WARRANTY_DAYS} ngày`,
            editable: false,
            note: 'Ghi cứng trong packages/constants.',
          },
        ],
        wallet_and_payments: [
          {
            key: 'topup_limits',
            label: 'Giới hạn nạp ví (mỗi lần)',
            value: '50.000 ₫ – 100.000.000 ₫',
            editable: false,
            note: 'Ràng buộc trong TopupWalletDto và PaymentsService.topupWallet (hiện là thanh toán mô phỏng phục vụ đồ án).',
          },
          {
            key: 'withdraw_limits',
            label: 'Giới hạn rút tiền (mỗi lần)',
            value: '50.000 ₫ – 500.000.000 ₫',
            editable: false,
            note: 'Ràng buộc trong RequestWithdrawalDto.',
          },
        ],
        booking_and_matching: [
          {
            key: 'booking_work_hours',
            label: 'Khung giờ phục vụ đặt đơn',
            value:
              '07:00 – 22:00 (đặt trước tối thiểu: không giới hạn, cho phép trước giờ làm ≤ 2 phút)',
            editable: false,
            note: 'Ghi cứng trong JobsService.createJob (thời lượng 15 phút – 12 giờ).',
          },
          {
            key: 'batch_matching_interval',
            label: 'Chu kỳ ghép đơn tự động (Hungarian Batch)',
            value: 'Mỗi 30 giây (@Cron */30)',
            editable: false,
            note: 'Cố định bằng decorator @Cron trong JobsService.runBatchHungarianMatching; bán kính gợi ý MatchingService ≤ 20 km.',
          },
          {
            key: 'sos_backup_env',
            label: 'Tham số SOS Backup (biến môi trường)',
            value: `TTL quyết định: ${process.env.SOS_BACKUP_CUSTOMER_DECISION_TTL_SECONDS || 300}s · Bán kính: ${process.env.SOS_BACKUP_MAX_DISTANCE_KM || 30} km · Kích thước đợt: ${process.env.SOS_BACKUP_WAVE_SIZE || 5}`,
            editable: false,
            note: 'Đọc từ biến môi trường của dịch vụ API trên Render (SOS_BACKUP_*).',
          },
        ],
        security_and_loyalty: [
          {
            key: 'otp_and_rate_limit',
            label: 'OTP & Giới hạn tần suất API',
            value: `OTP hết hạn ${OTP_EXPIRY_SECONDS}s · Rate limit mặc định ${RATE_LIMIT_MAX} req/phút`,
            editable: false,
            note: 'Ghi cứng trong packages/constants và app.config.ts.',
          },
          {
            key: 'loyalty_rates',
            label: 'Quy đổi điểm Loyalty (biến môi trường)',
            value: `Tích 1 điểm / ${Number(process.env.LOYALTY_EARN_VND_PER_POINT || 10000).toLocaleString('vi-VN')} ₫ · 1 điểm = ${Number(process.env.LOYALTY_POINT_VALUE_VND || 1000).toLocaleString('vi-VN')} ₫ · Đổi tối thiểu ${process.env.LOYALTY_MIN_REDEEM_POINTS || 100} điểm`,
            editable: false,
            note: 'Đọc từ biến môi trường LOYALTY_* trong LoyaltyService.',
          },
        ],
      },
    };
  }

  async updateSettings(
    actor: AdminActor,
    dto: {
      max_csv_export_rows?: number;
      support_phone_note?: string;
      support_email_note?: string;
      maintenance_banner?: string;
    },
  ) {
    const before = await this.settingModel
      .findById('default')
      .lean()
      .exec()
      .catch(() => null);

    const update: Record<string, unknown> = {};
    if (dto.max_csv_export_rows !== undefined) {
      const n = Math.trunc(Number(dto.max_csv_export_rows));
      if (!Number.isFinite(n) || n < 500 || n > 20000) {
        throw new BadRequestException('Giới hạn dòng xuất CSV phải nằm trong khoảng 500 – 20.000');
      }
      update['max_csv_export_rows'] = n;
    }
    if (dto.support_phone_note !== undefined) {
      update['support_phone_note'] = String(dto.support_phone_note).trim().slice(0, 100);
    }
    if (dto.support_email_note !== undefined) {
      update['support_email_note'] = String(dto.support_email_note).trim().slice(0, 120);
    }
    if (dto.maintenance_banner !== undefined) {
      update['maintenance_banner'] = String(dto.maintenance_banner).trim().slice(0, 300);
    }

    const actorId = actor?.sub ?? actor?.userId;
    if (actorId && Types.ObjectId.isValid(actorId)) {
      update['updated_by'] = new Types.ObjectId(actorId);
    }

    const updated = await this.settingModel
      .findByIdAndUpdate('default', { $set: update }, { upsert: true, new: true })
      .lean()
      .exec();

    await this.record({
      actor,
      action: 'settings.update',
      targetType: 'setting',
      targetId: 'default',
      targetLabel: 'Cài đặt vận hành Admin',
      beforeSummary: before
        ? {
            max_csv_export_rows: before.max_csv_export_rows,
            support_phone_note: before.support_phone_note,
            support_email_note: before.support_email_note,
            maintenance_banner: before.maintenance_banner,
          }
        : null,
      afterSummary: update,
    });

    return {
      editable: {
        max_csv_export_rows: updated?.max_csv_export_rows ?? DEFAULT_CSV_EXPORT_LIMIT,
        support_phone_note: updated?.support_phone_note ?? OFFICIAL_CONTACT_PHONE,
        support_email_note: updated?.support_email_note ?? OFFICIAL_CONTACT_EMAIL,
        maintenance_banner: updated?.maintenance_banner ?? '',
        updated_at: updated?.updated_at ?? new Date(),
      },
    };
  }
}
