import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { JobStatus, PaymentStatus, QuoteStatus, ContractStatus } from '@homemate/types';

export type JobDocument = Job & Document;
export type QuoteDocument = Quote & Document;
export type ContractDocument = Contract & Document;

// ─── Job Schema ───────────────────────────────────────────────────────────────

const JobAddressSchema = {
  full_address: { type: String, required: true },
  ward: { type: String },
  // district/city có thể trống khi geocoder không xác định được (xem JobAddressDto)
  district: { type: String },
  city: { type: String },
  location: {
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: { type: [Number], required: true },
  },
  notes: { type: String },
};

const JobEventSchema = {
  status: { type: String, enum: JobStatus, required: true },
  note: { type: String },
  actor_id: { type: Types.ObjectId, required: true },
  actor_role: { type: String, required: true },
  timestamp: { type: Date, default: Date.now },
};

const DisputeResolutionSchema = {
  action: {
    type: String,
    enum: ['refund_full', 'refund_partial', 'release_to_helper', 'reject_dispute'],
  },
  refund_amount: { type: Number, default: 0 },
  helper_payout: { type: Number, default: 0 },
  admin_note: { type: String },
  resolved_by: { type: Types.ObjectId, ref: 'User' },
  resolved_at: { type: Date },
};

const TeamMemberSchema = {
  helper_id: { type: Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['lead', 'member'], default: 'member' },
  status: { type: String, enum: ['invited', 'accepted', 'declined'], default: 'invited' },
  /** % tiền công thành viên nhận (lead nhận phần còn lại sau khi trừ tổng % của members) */
  split_percent: { type: Number, default: 0 },
  /** R23 Mục 4: báo giá riêng của thành viên (khách chọn trực tiếp từ danh sách báo giá) */
  quote_id: { type: Types.ObjectId, ref: 'Quote' },
  /** R23 Mục 4: tiền công thực nhận chính xác theo báo giá đã chọn của thành viên */
  fixed_payout: { type: Number },
  invited_at: { type: Date },
  responded_at: { type: Date },
};

/**
 * R25: Thợ bấm "Nhận đơn" (thay báo giá). Mỗi thợ 1 lần/đơn.
 * status: active = đang chờ khách chọn; withdrawn = thợ rút lại;
 * selected = khách đã chọn; closed = hết lượt (đơn đủ thợ / hủy / hết hạn).
 */
const JobAcceptanceSchema = {
  helper_id: { type: Types.ObjectId, ref: 'User', required: true },
  accepted_at: { type: Date, required: true },
  status: {
    type: String,
    enum: ['active', 'withdrawn', 'selected', 'closed'],
    default: 'active',
  },
  withdrawn_at: { type: Date },
  selected_at: { type: Date },
  /** Snapshot giá đã tính khi khách chọn thợ này (đơn nhóm: mỗi thợ đúng giá của mình) */
  price: { type: Object },
};

export type JobAcceptanceStatus = 'active' | 'withdrawn' | 'selected' | 'closed';

export interface JobAcceptance {
  helper_id: Types.ObjectId;
  accepted_at: Date;
  status: JobAcceptanceStatus;
  withdrawn_at?: Date;
  selected_at?: Date;
  price?: Record<string, unknown>;
}

@Schema({ timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }, versionKey: '__v' })
export class Job {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  customer_id: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Service', required: false })
  service_id?: Types.ObjectId;

  @Prop()
  custom_service_name?: string;

  @Prop()
  target_price?: number;

  @Prop()
  estimated_duration?: number;

  @Prop({ type: String, enum: JobStatus, default: JobStatus.DRAFT })
  status: JobStatus;

  @Prop({ required: true, maxlength: 200 })
  title: string;

  @Prop({ required: true })
  description: string;

  @Prop({ type: [String], default: [] })
  photos: string[];

  @Prop({ type: [String], default: [] })
  videos: string[];

  @Prop({ type: JobAddressSchema, required: true })
  address: {
    full_address: string;
    ward?: string;
    district: string;
    city: string;
    location: { type: 'Point'; coordinates: [number, number] };
    notes?: string;
  };

  @Prop()
  preferred_date?: Date;

  @Prop()
  preferred_time_start?: string;

  @Prop()
  preferred_time_end?: string;

  @Prop({ default: false })
  is_flexible_time: boolean;

  // ── SOS Emergency Fields ──────────────────────────────────────────────────
  @Prop({ default: false, index: true })
  is_sos: boolean;

  @Prop()
  sos_category?: string; // 'electric' | 'plumbing' | 'lock' | 'ac_gas'

  @Prop({ default: 0 })
  sos_surcharge?: number; // Phụ phí SOS khẩn cấp (VNĐ)

  @Prop({ default: 15 })
  sos_eta_minutes?: number; // Ước tính thời gian có mặt (phút)

  @Prop({ type: { min: Number, max: Number, estimated_duration: Number, confidence: Number } })
  ai_price_suggestion?: {
    min: number;
    max: number;
    estimated_duration?: number;
    confidence?: number;
  };

  @Prop({ default: 0 })
  total_quotes_count: number;

  // ── Giá cam kết / Fixed price (Roadmap Phase 1 — Feature 7) ─────────────
  // Snapshot từ Service tại thời điểm tạo đơn: nếu dịch vụ là giá cam kết,
  // đơn không nhận báo giá — thợ nhận việc trực tiếp với đúng giá này.
  @Prop({ default: false })
  is_fixed_price: boolean;

  @Prop({ default: 0 })
  fixed_price: number; // Giá cam kết (VNĐ) snapshot từ service.fixed_price

  // ── Đơn bảo hành 1 chạm (Roadmap Phase 1 — Feature 9) ────────────────────
  // Đơn bảo hành được tạo từ 1 đơn đã hoàn thành còn trong hạn bảo hành:
  // miễn phí (hợp đồng 0₫), gửi riêng cho chính thợ đã làm đơn gốc.
  @Prop({ default: false })
  is_warranty: boolean;

  @Prop({ type: Types.ObjectId, ref: 'Job', index: true })
  warranty_source_job_id?: Types.ObjectId; // Đơn gốc mà đơn bảo hành này phát sinh từ đó

  // ── Roadmap Phase 1: Private offer cho thợ yêu thích ─────────────────────
  // Khi còn hiệu lực, job chỉ hiển thị / nhận báo giá từ thợ được chỉ định.
  @Prop({ type: Types.ObjectId, ref: 'User' })
  private_offer_helper_id?: Types.ObjectId;

  @Prop()
  private_offer_expires_at?: Date;

  // ── Roadmap Phase 1: Job sinh từ gói định kỳ ──────────────────────────────
  @Prop({ type: Types.ObjectId, ref: 'RecurringPlan', index: true })
  recurring_plan_id?: Types.ObjectId;

  @Prop()
  occurrence_date?: string; // 'YYYY-MM-DD' — ngày của lượt định kỳ (chống sinh trùng)

  @Prop({ type: Types.ObjectId, ref: 'Quote' })
  selected_quote_id?: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  helper_id?: Types.ObjectId;

  // GPS captured for this assignment, never the helper's manually pinned work address.
  @Prop({
    type: { lat: Number, lng: Number, accuracy: Number, recorded_at: Number, helper_id: String },
  })
  live_helper_location?: {
    lat: number;
    lng: number;
    accuracy?: number;
    recorded_at: number;
    helper_id: string;
  };

  // ── SOS Backup: thay thợ giữa chừng (chỉ khi khách đã đồng ý đổi người) ────
  // Lưu vết lần thay thợ gần nhất để phía khách hiển thị banner "đã thay người
  // giúp việc do sự cố". Giá đơn + tiền khách đã trả KHÔNG đổi khi thay thợ.
  @Prop({
    type: {
      sos_request_id: { type: Types.ObjectId, ref: 'SosBackupRequest' },
      previous_helper_id: { type: Types.ObjectId, ref: 'User' },
      new_helper_id: { type: Types.ObjectId, ref: 'User' },
      new_helper_name: { type: String },
      reason: { type: String },
      replaced_at: { type: Date },
    },
  })
  sos_backup_replacement?: {
    sos_request_id: Types.ObjectId;
    previous_helper_id: Types.ObjectId;
    new_helper_id: Types.ObjectId;
    new_helper_name?: string;
    reason?: string;
    replaced_at: Date;
  };

  @Prop({ default: 0 })
  sos_backup_count: number; // Số lần đơn đã thay thợ qua SOS Backup

  // ── Roadmap Phase 1: Voucher ─────────────────────────────────────────────
  @Prop()
  voucher_code?: string; // Mã giảm giá khách gắn vào đơn (viết hoa)

  @Prop({ default: 0 })
  discount_amount: number; // Số tiền đã giảm chính thức (ghi nhận khi thanh toán)

  // ── Roadmap Phase 1: Loyalty (Feature 12) ────────────────────────────────
  // Snapshot ý định dùng điểm do khách gắn trước thanh toán; điểm chỉ bị trừ
  // thật tại thời điểm thanh toán (LoyaltyService.redeemAtPayment).
  @Prop({ default: 0 })
  loyalty_points_requested: number; // Số điểm khách muốn đổi cho đơn này

  @Prop({ default: 0 })
  loyalty_discount_amount: number; // Số tiền giảm tương ứng (snapshot lúc gắn điểm)

  /** Mốc đã khôi phục voucher + điểm loyalty cho khách khi hủy đơn theo chính
   *  sách SOS Backup — cờ chống khôi phục 2 lần (claim nguyên tử trước khi trả). */
  @Prop()
  benefits_restored_at?: Date;

  // ── Đơn nhóm / Team jobs (Roadmap Phase 1 — Feature 5) ───────────────────
  @Prop({ default: 1, min: 1, max: 4 })
  helpers_needed: number; // Số thợ cần cho đơn (1 = đơn thường như trước)

  /**
   * Đội thực hiện: lead = job.helper_id (người nhận đơn chính).
   * Members do lead mời, mỗi người có split_percent (% tiền công);
   * lead nhận phần % còn lại. Khi nghiệm thu, tiền công chia theo tỉ lệ này.
   */
  @Prop({ type: [TeamMemberSchema], default: [] })
  team: {
    helper_id: Types.ObjectId;
    role: 'lead' | 'member';
    status: 'invited' | 'accepted' | 'declined';
    split_percent: number;
    quote_id?: Types.ObjectId;
    fixed_payout?: number;
    invited_at?: Date;
    responded_at?: Date;
  }[];

  // ── R25: Nhận đơn + Top 3 + giá theo hạng thợ ─────────────────────────────
  @Prop({ type: [JobAcceptanceSchema], default: [] })
  acceptances: JobAcceptance[];

  /** Số máy (máy lạnh) / số mắt camera — mặc định 1 */
  @Prop({ default: 1, min: 1, max: 50 })
  unit_quantity: number;

  /** Biến thể giá của dịch vụ (vd 'camera' cho "Sửa khóa & Lắp Camera") */
  @Prop()
  pricing_variant?: string;

  /** Tiền đã chốt khi khách chọn thợ (cùng số với Contract) */
  @Prop()
  total_price?: number;

  @Prop()
  platform_fee?: number;

  @Prop()
  helper_receives?: number;

  /** Breakdown giá (giá gốc × hệ số hạng + phụ thu km); đơn nhóm: tổng + từng thợ */
  @Prop({ type: Object })
  price_breakdown?: Record<string, unknown>;

  @Prop({ type: String, enum: PaymentStatus, default: PaymentStatus.UNPAID })
  payment_status: PaymentStatus;

  @Prop({ default: 0 })
  paid_amount?: number;

  @Prop({ default: false })
  cash_commission_deducted?: boolean;

  @Prop()
  payment_method?: string;

  @Prop({ type: [String], default: [] })
  completion_photos: string[];

  @Prop({ type: [String], default: [] })
  completion_videos: string[];

  @Prop()
  completion_notes?: string;

  @Prop({ min: 1, max: 5 })
  customer_rating?: number;

  @Prop()
  completed_at?: Date;

  @Prop({ type: [String], default: [] })
  reminders_sent?: string[];

  @Prop({ default: false })
  review_reminder_sent?: boolean;

  @Prop()
  customer_review?: string;

  @Prop({ min: 1, max: 5 })
  helper_rating?: number;

  @Prop()
  helper_review?: string;

  @Prop({ type: [JobEventSchema], default: [] })
  events: {
    status: JobStatus;
    note?: string;
    actor_id: Types.ObjectId;
    actor_role: string;
    timestamp: Date;
  }[];

  @Prop()
  cancellation_reason?: string;

  @Prop({ type: Types.ObjectId })
  cancelled_by?: Types.ObjectId;

  /** Vai trò của người hủy đơn ('customer' | 'helper' | 'admin') — F15: banner hiển thị đúng người hủy */
  @Prop()
  cancelled_by_role?: string;

  // ── Dispute & Refund Evidence Fields ──────────────────────────────────────
  @Prop()
  dispute_reason?: string;

  @Prop({ type: [String], default: [] })
  dispute_photos: string[];

  @Prop({ type: Types.ObjectId, ref: 'User' })
  dispute_opened_by?: Types.ObjectId;

  @Prop()
  dispute_opened_at?: Date;

  @Prop({ type: DisputeResolutionSchema })
  dispute_resolution?: {
    action: 'refund_full' | 'refund_partial' | 'release_to_helper' | 'reject_dispute';
    refund_amount?: number;
    helper_payout?: number;
    admin_note?: string;
    resolved_by?: Types.ObjectId;
    resolved_at?: Date;
  };

  @Prop()
  expires_at?: Date;

  @Prop({ type: [{ type: Types.ObjectId, ref: 'User' }], default: [] })
  rejected_helper_ids?: Types.ObjectId[];

  @Prop({ default: false })
  expiry_reminder_sent?: boolean;

  // R7 item 3: lần gửi lại đơn cho thợ gần đây gần nhất (chống spam nút gửi lại)
  @Prop()
  last_rebroadcast_at?: Date;

  // R7 item 1: khóa "giờ bắt đầu" đã gửi thông báo chưa có thợ (dạng
  // "YYYY-MM-DDTHH:MM" — ngày + giờ làm). Dời giờ (B7) đổi khóa → đồng hồ
  // 5 phút của rule auto-cancel chạy lại theo giờ mới.
  @Prop()
  overdue_notified_for?: string;

  // R7 watchdog (iii)/(iv): cờ đơn có nguy cơ kẹt (thợ chưa bắt đầu sau
  // giờ hẹn / khách chưa nghiệm thu nhiều ngày) + mốc lần đầu phát hiện,
  // để admin lọc/xem. Chỉ phát hiện + nhắc — không tự hủy/hoàn.
  @Prop({ type: [String], default: [] })
  at_risk_flags?: string[];

  @Prop()
  at_risk_detected_at?: Date;

  // B101: đã gửi thông báo ưu đãi riêng hết hạn cho thợ (1 lần)
  @Prop({ default: false })
  private_offer_expiry_notified?: boolean;

  // F7: Cờ thử lại hoàn tiền cho khách khi hủy đơn
  @Prop({ default: false })
  refund_pending_retry?: boolean;

  @Prop({ default: 0 })
  refund_retry_count?: number;

  @Prop({ type: Number })
  refund_pending_amount?: number;

  @Prop({ type: String })
  refund_pending_reason?: string;

  /** P0-2: Tổng số tiền đã hoàn cho đơn này (dùng cho claim nguyên tử tránh hoàn vượt netPaid) */
  @Prop({ default: 0 })
  refunded_amount?: number;

  /** P0-4: Thợ xác nhận đã nhận đủ tiền mặt trực tiếp từ khách */
  @Prop({ type: Boolean, default: false })
  helper_cash_confirmed?: boolean;

  @Prop({ type: Date })
  helper_cash_confirmed_at?: Date;

  created_at: Date;
  updated_at: Date;
}

export const JobSchema = SchemaFactory.createForClass(Job);
JobSchema.index({ customer_id: 1, status: 1 });
JobSchema.index({ helper_id: 1, status: 1 });
JobSchema.index({ service_id: 1, status: 1 });
JobSchema.index({ 'address.location': '2dsphere' });
JobSchema.index({ status: 1, created_at: -1 });
JobSchema.index({ status: 1, expires_at: 1 });
JobSchema.index({ 'acceptances.helper_id': 1, status: 1 });

// ─── Quote Schema ─────────────────────────────────────────────────────────────

const MaterialsBreakdownSchema = {
  name: { type: String, required: true },
  quantity: { type: Number, required: true },
  unit_price: { type: Number, required: true },
};

@Schema({ timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }, versionKey: false })
export class Quote {
  @Prop({ type: Types.ObjectId, ref: 'Job', required: true })
  job_id: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  helper_id: Types.ObjectId;

  @Prop({ type: String, enum: QuoteStatus, default: QuoteStatus.PENDING })
  status: QuoteStatus;

  @Prop({ required: true, min: 0 })
  labor_cost: number;

  @Prop({ default: 0 })
  materials_cost: number;

  @Prop({ required: true, min: 0 })
  total_price: number;

  @Prop({ default: 0 })
  platform_fee: number;

  @Prop({ default: 0 })
  helper_receives: number;

  @Prop({ required: true, min: 0.5 })
  estimated_duration: number;

  @Prop({ default: 0 })
  warranty_days: number;

  @Prop()
  notes?: string;

  @Prop()
  rejection_reason?: string;

  @Prop({ type: [MaterialsBreakdownSchema], default: [] })
  materials_breakdown: { name: string; quantity: number; unit_price: number }[];

  @Prop()
  available_date?: Date;

  @Prop()
  available_time_start?: string;

  @Prop()
  available_time_end?: string;

  @Prop({ required: true })
  expires_at: Date;

  @Prop({ default: false })
  unverified_hidden_notified?: boolean;

  created_at: Date;
  updated_at: Date;
}

export const QuoteSchema = SchemaFactory.createForClass(Quote);
QuoteSchema.index({ job_id: 1, helper_id: 1 }, { unique: true });
QuoteSchema.index({ job_id: 1, status: 1 });
QuoteSchema.index({ helper_id: 1, status: 1 });
QuoteSchema.index({ expires_at: 1 });

// ─── Contract Schema ──────────────────────────────────────────────────────────

const ContractAmendmentSchema = {
  proposed_by: { type: Types.ObjectId, ref: 'User', required: true },
  proposed_role: { type: String, required: true },
  additional_labor_cost: { type: Number, default: 0 },
  additional_materials_cost: { type: Number, default: 0 },
  reason: { type: String, required: true },
  photos: { type: [String], default: [] },
  status: { type: String, enum: ['pending', 'accepted', 'rejected'], default: 'pending' },
  rejection_reason: { type: String },
  created_at: { type: Date, default: Date.now },
  responded_at: { type: Date },
};

@Schema({ timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }, versionKey: false })
export class Contract {
  @Prop({ type: Types.ObjectId, ref: 'Job', required: true, unique: true })
  job_id: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Quote' })
  quote_id?: Types.ObjectId;

  /** R25: breakdown giá theo công thức (giá gốc × hệ số hạng + phụ thu km) */
  @Prop({ type: Object })
  price_breakdown?: Record<string, unknown>;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  customer_id: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  helper_id: Types.ObjectId;

  @Prop({ type: String, enum: ContractStatus, default: ContractStatus.ACTIVE })
  status: ContractStatus;

  @Prop({ required: true })
  labor_cost: number;

  @Prop({ default: 0 })
  materials_cost: number;

  @Prop({ required: true })
  total_price: number;

  @Prop({ default: 0 })
  platform_fee: number;

  @Prop({ required: true })
  helper_receives: number;

  @Prop({ default: 0 })
  warranty_days: number;

  @Prop({ required: true })
  scheduled_at: Date;

  @Prop({ type: [String], default: [] })
  before_photos: string[];

  @Prop({ type: [String], default: [] })
  after_photos: string[];

  @Prop({ type: [ContractAmendmentSchema], default: [] })
  amendments: {
    _id?: Types.ObjectId;
    proposed_by: Types.ObjectId;
    proposed_role: string;
    additional_labor_cost: number;
    additional_materials_cost: number;
    reason: string;
    photos: string[];
    status: 'pending' | 'accepted' | 'rejected';
    rejection_reason?: string;
    created_at: Date;
    responded_at?: Date;
  }[];

  @Prop()
  signed_by_customer_at?: Date;

  @Prop()
  signed_by_helper_at?: Date;

  @Prop()
  completed_at?: Date;

  created_at: Date;
  updated_at: Date;
}

export const ContractSchema = SchemaFactory.createForClass(Contract);
ContractSchema.index({ job_id: 1 }, { unique: true });
ContractSchema.index({ customer_id: 1 });
ContractSchema.index({ helper_id: 1 });
