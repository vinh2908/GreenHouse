import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  IsBoolean,
  IsDateString,
  MaxLength,
  IsNumber,
  IsInt,
  IsIn,
  IsEnum,
  IsMongoId,
  Min,
  Max,
  ArrayMinSize,
  ArrayMaxSize,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class JobAddressLocationDto {
  @ApiProperty({ example: 'Point' })
  @IsString()
  type: string;

  @ApiProperty({ example: [106.6297, 10.8231], description: '[longitude, latitude]' })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsNumber({}, { each: true })
  coordinates: [number, number];
}

export class JobAddressDto {
  @ApiProperty() @IsString() @IsNotEmpty() full_address: string;
  @ApiPropertyOptional() @IsOptional() @IsString() ward?: string;
  // district/city không bắt buộc: reverse-geocode (OSM/Goong) ở nhiều khu vực
  // không trả được quận/thành phố — tọa độ + full_address mới là nguồn sự thật,
  // không được bịa giá trị mặc định để lấp chỗ trống.
  @ApiPropertyOptional() @IsOptional() @IsString() district?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() city?: string;

  @ApiProperty({ type: JobAddressLocationDto })
  @ValidateNested()
  @Type(() => JobAddressLocationDto)
  location: JobAddressLocationDto;

  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}

export class CreateJobDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsMongoId({ message: 'service_id không hợp lệ' })
  service_id?: string;

  @ApiPropertyOptional({ description: 'Tên dịch vụ tùy chỉnh tự ghi' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  custom_service_name?: string;

  @ApiPropertyOptional({ description: 'Giá mở đầu để deal (VNĐ, tối thiểu 50.000)' })
  @IsOptional()
  @IsNumber()
  @Min(50000, { message: 'Giá mở đầu deal tối thiểu là 50.000₫' })
  target_price?: number;
  @ApiProperty({ maxLength: 200 }) @IsString() @IsNotEmpty() @MaxLength(200) title: string;
  @ApiProperty() @IsString() @IsNotEmpty() description: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  photos?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  videos?: string[];

  @ApiProperty({ type: JobAddressDto })
  @ValidateNested()
  @Type(() => JobAddressDto)
  address: JobAddressDto;

  @ApiPropertyOptional() @IsOptional() @IsDateString() preferred_date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() preferred_time_start?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() preferred_time_end?: string;
  @ApiPropertyOptional({
    description: 'Thời lượng ước tính (giờ) — cùng thang với báo giá (0,5–12 giờ)',
    minimum: 0.5,
    maximum: 12,
  })
  @IsOptional()
  @IsNumber()
  @Min(0.5, { message: 'Thời lượng công việc tối thiểu là 0,5 giờ' })
  @Max(12, { message: 'Thời lượng công việc tối đa là 12 giờ' })
  estimated_duration?: number;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() is_flexible_time?: boolean;

  @ApiPropertyOptional({
    description: 'Gửi riêng cho thợ yêu thích này trước khi mở công khai',
  })
  @IsOptional()
  @IsMongoId({ message: 'private_offer_helper_id không hợp lệ' })
  private_offer_helper_id?: string;

  @ApiPropertyOptional({ default: 24, description: 'Số giờ ưu tiên riêng (1–72)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(72)
  private_offer_hours?: number;

  @ApiPropertyOptional({ description: 'Mã giảm giá (voucher) gắn kèm đơn' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  voucher_code?: string;

  @ApiPropertyOptional({
    description: 'Số thợ cần cho đơn nhóm (1–4, mặc định 1)',
    minimum: 1,
    maximum: 4,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(4)
  helpers_needed?: number;

  @ApiPropertyOptional({
    description: 'Số lượng đơn vị (vd: số mắt camera / số thiết bị)',
    minimum: 1,
    maximum: 50,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  unit_quantity?: number;

  @ApiPropertyOptional({
    enum: ['standard', 'plus', 'premium'],
    description: 'Hạng thợ khách hàng yêu cầu trước khi đăng (R44)',
  })
  @IsOptional()
  @IsIn(['standard', 'plus', 'premium'])
  requested_tier?: 'standard' | 'plus' | 'premium';
}

export class InviteTeamMemberDto {
  @ApiProperty({ description: 'ID thợ được mời vào nhóm' })
  @IsMongoId()
  helper_id: string;

  @ApiProperty({ description: '% tiền công thành viên nhận (1–90)', minimum: 1, maximum: 90 })
  @IsInt()
  @Min(1)
  @Max(90)
  split_percent: number;
}

export class RespondTeamInvitationDto {
  @ApiProperty({ enum: ['accept', 'decline'] })
  @IsEnum(['accept', 'decline'])
  action: 'accept' | 'decline';
}

export class RebookJobDto {
  @ApiPropertyOptional({ description: 'Ngày làm mới (mặc định: mai)' })
  @IsOptional()
  @IsDateString()
  preferred_date?: string;

  @ApiPropertyOptional({ description: 'Giờ bắt đầu mới (mặc định: giữ giờ của đơn cũ)' })
  @IsOptional()
  @IsString()
  preferred_time_start?: string;

  @ApiPropertyOptional({
    description:
      'Thời lượng ước tính (giờ, 0,5–12) — dùng khi đơn gốc chỉ có duration mà thiếu giờ kết thúc, hoặc muốn đặt lại với thời lượng khác (ưu tiên hơn cặp giờ của đơn cũ)',
    minimum: 0.5,
    maximum: 12,
  })
  @IsOptional()
  @IsNumber()
  @Min(0.5, { message: 'Thời lượng công việc tối thiểu là 0,5 giờ' })
  @Max(12, { message: 'Thời lượng công việc tối đa là 12 giờ' })
  estimated_duration?: number;

  @ApiPropertyOptional({
    default: true,
    description: 'Ưu tiên gửi riêng cho thợ của đơn cũ trong thời gian chờ',
  })
  @IsOptional()
  @IsBoolean()
  private_offer?: boolean;

  @ApiPropertyOptional({ default: 24 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(72)
  private_offer_hours?: number;
}

export class CreateSosJobDto {
  @ApiProperty({
    example: 'electrician',
    description: 'Loại sự cố khẩn cấp: electrician | plumbing | locksmith | ac_repair',
  })
  @IsString()
  @IsNotEmpty()
  category: string;

  @ApiProperty({ example: 'Chập điện khét ổ cắm phòng khách' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiProperty({ example: 'Ổ cắm tóe lửa và có mùi khét, cần thợ xử lý khẩn cấp...' })
  @IsString()
  @IsNotEmpty()
  description: string;

  @ApiProperty({ type: JobAddressDto })
  @ValidateNested()
  @Type(() => JobAddressDto)
  address: JobAddressDto;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  photos?: string[];

  @ApiPropertyOptional({
    description: 'Phụ phí (nếu client gửi, server sẽ bỏ qua và dùng SOS_SURCHARGE_VND)',
  })
  @IsOptional()
  @IsNumber()
  surcharge?: number;
}

export class CreateQuoteDto {
  @ApiProperty({ example: 200000 })
  @IsNumber()
  @Min(50000, { message: 'Tiền công báo giá tối thiểu là 50.000₫' })
  @Max(1_000_000_000)
  labor_cost: number;
  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1_000_000_000)
  materials_cost?: number;
  @ApiProperty({ example: 3 })
  @IsNumber()
  @Min(0.5)
  @Max(12, { message: 'Thời lượng công việc tối đa là 12 giờ' })
  estimated_duration: number;
  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  warranty_days?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() available_date?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() available_time_start?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() available_time_end?: string;
  @ApiPropertyOptional({ type: Array })
  @IsOptional()
  @IsArray()
  materials_breakdown?: { name: string; quantity: number; unit_price: number }[];
}

export class SelectQuoteDto {
  @ApiProperty() @IsMongoId() quote_id: string;
  // P1-1: optional — when missing (or the old tomorrow-09:00 default), the
  // backend derives scheduled_at from the job's real preferred_date +
  // preferred_time_start instead of booking tomorrow 09:00.
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  scheduled_at?: string;
}

export class SelectHelperDto {
  @ApiProperty({ description: 'ID của thợ trong Top 3 được khách hàng chọn' })
  @IsMongoId({ message: 'helper_id không hợp lệ' })
  helper_id: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  scheduled_at?: string;
}

export class CompleteJobDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  completion_photos?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  completion_videos?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  completion_notes?: string;
}

export class ReviewJobDto {
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5) rating: number;
  @ApiPropertyOptional() @IsOptional() @IsString() review?: string;
  @ApiPropertyOptional({ description: 'Phương thức thanh toán (cash | vietqr | momo)' })
  @IsOptional()
  @IsString()
  payment_method?: string;
}

export class CancelJobDto {
  @ApiProperty() @IsString() @IsNotEmpty() reason: string;
}

export class OpenDisputeDto {
  @ApiProperty({ description: 'Lý do khiếu nại / chưa đạt chuẩn nghiệm thu' })
  @IsString()
  @IsNotEmpty()
  reason: string;

  @ApiPropertyOptional({ type: [String], description: 'Ảnh bằng chứng sự cố / khiếu nại' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  photos?: string[];
}

export class ResolveDisputeDto {
  @ApiProperty({ enum: ['refund_full', 'refund_partial', 'release_to_helper', 'reject_dispute'] })
  @IsIn(['refund_full', 'refund_partial', 'release_to_helper', 'reject_dispute'])
  action: 'refund_full' | 'refund_partial' | 'release_to_helper' | 'reject_dispute';

  @ApiPropertyOptional({ description: 'Số tiền hoàn lại cho khách (dùng khi refund_partial)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  refund_amount?: number;

  @ApiProperty({ description: 'Ghi chú phán quyết của Admin' })
  @IsString()
  @IsNotEmpty()
  admin_note: string;
}

export class ProposeAmendmentDto {
  @ApiPropertyOptional({ default: 0, description: 'Tiền công phát sinh thêm (VNĐ)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100_000_000)
  additional_labor_cost?: number;

  @ApiPropertyOptional({ default: 0, description: 'Tiền vật tư / linh kiện phát sinh thêm (VNĐ)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100_000_000)
  additional_materials_cost?: number;

  @ApiProperty({ description: 'Lý do phát sinh chi phí / vật tư' })
  @IsString()
  @IsNotEmpty()
  reason: string;

  @ApiPropertyOptional({ type: [String], description: 'Ảnh chụp vật tư / hóa đơn phát sinh' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  photos?: string[];
}

export class RespondAmendmentDto {
  @ApiProperty({ enum: ['accept', 'reject'] })
  @IsIn(['accept', 'reject'])
  action: 'accept' | 'reject';

  @ApiPropertyOptional({
    description: 'Lý do từ chối sửa đổi hợp đồng (bắt buộc khi action = reject)',
  })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class UpdateJobDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ type: JobAddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => JobAddressDto)
  address?: JobAddressDto;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  photos?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  videos?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  preferred_date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  preferred_time_start?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  preferred_time_end?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_flexible_time?: boolean;
}

export class CreateWarrantyDto {
  @ApiProperty({ description: 'Mô tả vấn đề cần bảo hành' })
  @IsString()
  @IsNotEmpty()
  issue_description: string;

  @ApiPropertyOptional({ description: 'Ngày hẹn bảo hành mong muốn (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  preferred_date?: string;

  @ApiPropertyOptional({ description: 'Giờ bắt đầu mong muốn (HH:mm)' })
  @IsOptional()
  @IsString()
  preferred_time_start?: string;

  @ApiPropertyOptional({
    description:
      'Thời lượng ước tính (giờ, 0,5–12) — dùng khi đơn gốc chỉ có duration mà thiếu giờ kết thúc, hoặc muốn hẹn bảo hành với thời lượng khác (ưu tiên hơn cặp giờ của đơn cũ)',
    minimum: 0.5,
    maximum: 12,
  })
  @IsOptional()
  @IsNumber()
  @Min(0.5, { message: 'Thời lượng công việc tối thiểu là 0,5 giờ' })
  @Max(12, { message: 'Thời lượng công việc tối đa là 12 giờ' })
  estimated_duration?: number;
}
