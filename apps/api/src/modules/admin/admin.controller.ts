import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { UserRole } from '@homemate/types';
import { AdminService } from './admin.service';
import { AdminExportService } from './admin-export.service';
import { AdminCsvExportService, CsvExportResult } from './admin-csv-export.service';
import { AdminSheetsSyncService } from './admin-sheets-sync.service';
import { AdminActor, AdminAuditService } from './admin-audit.service';
import {
  AdminAssignHelperDto,
  AdminDirectRefundDto,
  AdminKycActionDto,
  AdminResolveSosDto,
  AdminSuspendDto,
  AdminUpdateJobStatusDto,
  AdminWaivePenaltyDto,
} from './dto/admin.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AdminAccess, Roles } from '../../common/decorators/roles.decorator';

class BroadcastDto {
  @ApiProperty() @IsString() @IsNotEmpty() title: string;
  @ApiProperty() @IsString() @IsNotEmpty() body: string;
  @ApiPropertyOptional({ enum: ['all', 'customers', 'helpers', 'user'] })
  @IsOptional()
  @IsIn(['all', 'customers', 'helpers', 'user'])
  audience?: 'all' | 'customers' | 'helpers' | 'user';
  @ApiPropertyOptional() @IsOptional() @IsString() target_user_id?: string;
}

class BulkSuspendDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  user_ids: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

class UpdateAdminLevelDto {
  @ApiProperty({ enum: ['full', 'read_only'] })
  @IsIn(['full', 'read_only'])
  level: 'full' | 'read_only';
}

class UpdateSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(500) @Max(20000) max_csv_export_rows?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() support_phone_note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() support_email_note?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() maintenance_banner?: string;
}

// B90: phân trang admin — page >= 1, limit 1-100; sai -> 400 (không lặng lẽ mặc định)
export function parseAdminPagination(
  page?: number | string,
  limit?: number | string,
): { page: number; limit: number } {
  const p = page === undefined || page === '' ? 1 : Number(page);
  const l = limit === undefined || limit === '' ? 20 : Number(limit);
  if (!Number.isInteger(p) || p < 1) {
    throw new BadRequestException('page phải là số nguyên >= 1');
  }
  if (!Number.isInteger(l) || l < 1 || l > 100) {
    throw new BadRequestException('limit phải là số nguyên trong khoảng 1-100');
  }
  return { page: p, limit: l };
}

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly adminExportService: AdminExportService,
    private readonly adminSheetsSyncService: AdminSheetsSyncService,
    @Optional() private readonly adminCsvExportService?: AdminCsvExportService,
    @Optional() private readonly adminAuditService?: AdminAuditService,
  ) {}

  // ─── Dashboard & Export ───────────────────────────────────────────────────

  @Get('dashboard')
  @ApiOperation({ summary: '[Admin] Thống kê tổng quan dashboard' })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getDashboardStats(@Query('from') from?: string, @Query('to') to?: string) {
    return this.adminService.getDashboardStats(from, to);
  }

  @Get('export/excel')
  @ApiOperation({ summary: '[Admin] Xuất toàn bộ dữ liệu quản trị ra file Excel 8 sheet (.xlsx)' })
  async exportExcel(@Res() res: Response) {
    const buffer = await this.adminExportService.exportAllToExcelBuffer();
    const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${vnNow.getUTCFullYear()}${pad(vnNow.getUTCMonth() + 1)}${pad(vnNow.getUTCDate())}-${pad(vnNow.getUTCHours())}${pad(vnNow.getUTCMinutes())}`;
    const filename = `GreenHouse-BaoCao-${stamp}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.status(200).send(buffer);
  }

  @Get('export/csv/:entity')
  @ApiOperation({
    summary: '[Admin] Xuất CSV theo bộ lọc (Đơn hàng, Giao dịch, Người dùng, Thợ, Đánh giá)',
  })
  async exportCsv(
    @Param('entity') entity: string,
    @Query() query: Record<string, string>,
    @Res() res: Response,
  ) {
    if (!this.adminCsvExportService) {
      throw new BadRequestException('CSV export service unavailable');
    }
    let result: CsvExportResult;
    if (entity === 'jobs') {
      result = await this.adminCsvExportService.exportJobsCsv(query);
    } else if (entity === 'transactions') {
      result = await this.adminCsvExportService.exportTransactionsCsv(query);
    } else if (entity === 'users') {
      result = await this.adminCsvExportService.exportUsersCsv(query);
    } else if (entity === 'helpers') {
      result = await this.adminCsvExportService.exportHelpersCsv(query);
    } else if (entity === 'reviews') {
      result = await this.adminCsvExportService.exportReviewsCsv(query);
    } else {
      throw new BadRequestException(
        'Loại xuất CSV không hợp lệ (chấp nhận: jobs, transactions, users, helpers, reviews)',
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Export-Total', String(result.total));
    res.setHeader('X-Export-Count', String(result.exported));
    res.setHeader('X-Export-Limit', String(result.limit));
    res.setHeader('X-Export-Truncated', result.truncated ? 'true' : 'false');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-Export-Total, X-Export-Count, X-Export-Limit, X-Export-Truncated, Content-Disposition',
    );
    res.status(200).send(result.buffer);
  }

  @Post('export/sheets/sync')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Đồng bộ toàn bộ 8 tab báo cáo lên Google Sheets' })
  async syncGoogleSheets(@CurrentUser() actor?: AdminActor) {
    return this.adminSheetsSyncService.syncToGoogleSheets(actor);
  }

  @Get('export/sheets/status')
  @ApiOperation({ summary: '[Admin] Kiểm tra trạng thái đồng bộ Google Sheets' })
  async getGoogleSheetsStatus() {
    return this.adminSheetsSyncService.getStatus();
  }

  // ─── Audit logs & Settings ────────────────────────────────────────────────

  @Get('audit-logs')
  @ApiOperation({ summary: '[Admin] Nhật ký thao tác quản trị viên' })
  async getAuditLogs(
    @Query('search') search?: string,
    @Query('action') action?: string,
    @Query('target_type') targetType?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const { page: p, limit: l } = parseAdminPagination(page, limit);
    if (!this.adminAuditService) {
      return { logs: [], total: 0, page: p, limit: l, total_pages: 0 };
    }
    return this.adminAuditService.queryLogs({
      search,
      action,
      targetType,
      from,
      to,
      page: p,
      limit: l,
    });
  }

  @Get('settings')
  @ApiOperation({ summary: '[Admin] Xem cài đặt vận hành và tham số hệ thống' })
  async getSettings() {
    if (!this.adminAuditService) return { editable: {}, readonly_runtime: {} };
    return this.adminAuditService.getSettings();
  }

  @Patch('settings')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Cập nhật cài đặt vận hành cho phép chỉnh sửa' })
  async updateSettings(@Body() dto: UpdateSettingsDto, @CurrentUser() adminUser: any) {
    if (!this.adminAuditService) {
      throw new BadRequestException('Settings service unavailable');
    }
    return this.adminAuditService.updateSettings(adminUser, dto);
  }

  // ─── Notifications ────────────────────────────────────────────────────────

  @Get('notifications')
  @ApiOperation({ summary: '[Admin] B108: Lịch sử thông báo đã gửi' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'type', required: false, type: String })
  @ApiQuery({ name: 'user_id', required: false, type: String })
  @ApiQuery({ name: 'grouped', required: false, type: Boolean })
  @ApiQuery({ name: 'source', required: false, enum: ['all', 'admin', 'auto'] })
  @ApiQuery({ name: 'search', required: false, type: String })
  async getSentNotifications(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('type') type?: string,
    @Query('user_id') userId?: string,
    @Query('grouped') grouped?: string,
    @Query('source') source?: string,
    @Query('search') search?: string,
  ) {
    const { page: p, limit: l } = parseAdminPagination(page, limit);
    return this.adminService.getSentNotifications(
      p,
      l,
      type,
      userId,
      grouped === 'true',
      source,
      search,
    );
  }

  @Post('notifications/send')
  @AdminAccess('write')
  @ApiOperation({
    summary: '[Admin] Gửi thông báo theo đối tượng (toàn hệ thống / khách / thợ / 1 người)',
  })
  async sendTargetedNotification(@Body() dto: BroadcastDto, @CurrentUser() adminUser: any) {
    return this.adminService.sendAdminNotification(dto, adminUser);
  }

  @Post('notifications/broadcast')
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] Gửi thông báo tới tất cả hoặc theo đối tượng' })
  async broadcast(@Body() dto: BroadcastDto, @CurrentUser() adminUser: any) {
    return this.adminService.sendAdminNotification(dto, adminUser);
  }

  // ─── Users ────────────────────────────────────────────────────────────────

  @Get('users')
  @ApiOperation({ summary: '[Admin] Danh sách người dùng' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'role', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getUsers(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('role') role?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const { page: pg, limit: lm } = parseAdminPagination(page, limit);
    return this.adminService.getUsers(search, status, pg, lm, role, from, to);
  }

  @Post('users/bulk-suspend')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Đình chỉ hàng loạt tối đa 50 tài khoản (không xóa)' })
  async bulkSuspendUsers(@Body() dto: BulkSuspendDto, @CurrentUser() adminUser: any) {
    return this.adminService.bulkSuspendUsers(dto.user_ids, dto.reason, adminUser);
  }

  @Get('users/:id')
  @ApiOperation({ summary: '[Admin] Chi tiết người dùng' })
  async getUser(@Param('id') id: string) {
    return this.adminService.getUserDetail(id);
  }

  @Patch('users/:id/suspend')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Đình chỉ tài khoản người dùng' })
  async suspendUser(
    @Param('id') id: string,
    @Body() dto: AdminSuspendDto,
    @CurrentUser() adminUser: any,
  ) {
    return this.adminService.suspendUser(id, dto.reason, adminUser);
  }

  @Patch('users/:id/activate')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Kích hoạt lại tài khoản' })
  async activateUser(@Param('id') id: string, @CurrentUser() adminUser: any) {
    return this.adminService.activateUser(id, adminUser);
  }

  @Patch('users/:id/delete')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] B107: Xoá mềm tài khoản (không xoá cứng, không xoá admin)' })
  async deleteUser(@Param('id') id: string, @CurrentUser() adminUser: any) {
    return this.adminService.deleteUser(id, adminUser);
  }

  @Patch('users/:id/restore')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] B107: Khôi phục tài khoản đã xoá mềm' })
  async restoreUser(@Param('id') id: string, @CurrentUser() adminUser: any) {
    return this.adminService.restoreUser(id, adminUser);
  }

  @Patch('users/:id/admin-level')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Cập nhật quyền quản trị (full / read_only)' })
  async setAdminAccessLevel(
    @Param('id') id: string,
    @Body() dto: UpdateAdminLevelDto,
    @CurrentUser() adminUser: any,
  ) {
    return this.adminService.setAdminAccessLevel(id, dto.level, adminUser);
  }

  // ─── Helpers / KYC ───────────────────────────────────────────────────────

  @Get('helpers')
  @ApiOperation({ summary: '[Admin] Danh sách người giúp việc' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['unsubmitted', 'pending', 'approved', 'rejected'],
  })
  @ApiQuery({ name: 'online_status', required: false, enum: ['online', 'busy', 'offline'] })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getHelpers(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('online_status') onlineStatus?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const { page: pg, limit: lm } = parseAdminPagination(page, limit);
    return this.adminService.getHelpers(search, status, pg, lm, onlineStatus, from, to);
  }

  @Get('helpers/kyc/pending')
  @ApiOperation({ summary: '[Admin] Danh sách hồ sơ KYC chờ duyệt' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getPendingKyc(@Query('page') page?: number, @Query('limit') limit?: number) {
    const { page: pg, limit: lm } = parseAdminPagination(page, limit);
    return this.adminService.getPendingKyc(pg, lm);
  }

  @Patch('helpers/:userId/kyc/approve')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Duyệt hồ sơ KYC helper' })
  async approveKyc(@Param('userId') userId: string, @CurrentUser() adminUser: any) {
    return this.adminService.approveKyc(userId, adminUser);
  }

  @Patch('helpers/:userId/kyc/reject')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Từ chối hồ sơ KYC helper' })
  async rejectKyc(
    @Param('userId') userId: string,
    @Body() dto: AdminKycActionDto,
    @CurrentUser() adminUser: any,
  ) {
    return this.adminService.rejectKyc(userId, dto.reason ?? 'Hồ sơ không hợp lệ', adminUser);
  }

  // ─── Jobs ─────────────────────────────────────────────────────────────────

  @Get('jobs')
  @ApiOperation({ summary: '[Admin] Danh sách tất cả jobs' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({
    name: 'at_risk',
    required: false,
    description: 'true = chỉ đơn có cờ nguy cơ kẹt (R7)',
  })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getJobs(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('at_risk') atRisk?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const { page: pg, limit: lm } = parseAdminPagination(page, limit);
    return this.adminService.getJobs(status, search, pg, lm, atRisk === 'true', from, to);
  }

  @Get('jobs/:id')
  @ApiOperation({ summary: '[Admin] Chi tiết job' })
  async getJob(@Param('id') id: string) {
    return this.adminService.getJobById(id);
  }

  @Patch('jobs/:id/status')
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] Đổi trạng thái job thủ công' })
  async updateJobStatus(
    @Param('id') id: string,
    @Body() dto: AdminUpdateJobStatusDto,
    @CurrentUser() adminUser: any,
  ) {
    const adminId = adminUser?.sub || adminUser?._id || adminUser?.id;
    return this.adminService.updateJobStatus(id, dto.status, dto.note, adminId, adminUser);
  }

  @Post('jobs/:id/refund')
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] Hoàn tiền ngoài luồng tranh chấp' })
  async directRefund(
    @Param('id') id: string,
    @Body() dto: AdminDirectRefundDto,
    @CurrentUser() adminUser: any,
  ) {
    const adminId = adminUser?.sub || adminUser?._id || adminUser?.id;
    return this.adminService.directRefund(id, Number(dto.amount), dto.reason, adminId, adminUser);
  }

  @Post('jobs/:id/assign-helper')
  @AdminAccess('write')
  @ApiOperation({
    summary: '[Admin] B11: Gán thợ thủ công cho đơn hàng (Hungarian matching hoặc gán tay)',
  })
  async assignHelper(
    @Param('id') id: string,
    @Body() dto: AdminAssignHelperDto,
    @CurrentUser() adminUser: any,
  ) {
    const adminId = adminUser?.sub || adminUser?._id || adminUser?.id;
    return this.adminService.adminAssignHelper(id, dto.helper_id, adminId, adminUser);
  }

  @Post('jobs/:id/repair-stuck')
  @AdminAccess('write')
  @ApiOperation({
    summary:
      '[Admin] I3: Sửa đơn kẹt đã có thợ nhưng không có hợp đồng (unassign về OPEN hoặc backfill hợp đồng)',
  })
  async repairStuckAssignedJob(
    @Param('id') id: string,
    @Body() dto: { mode?: 'unassign' | 'backfill' },
    @CurrentUser() adminUser: any,
  ) {
    const adminId = adminUser?.sub || adminUser?._id || adminUser?.id;
    const mode = dto?.mode !== undefined ? dto.mode : 'unassign';
    return this.adminService.repairStuckAssignedJob(id, mode as any, adminId, adminUser);
  }

  // ─── SOS Backup oversight ─────────────────────────────────────────────────

  @Get('sos-backup/flagged')
  @ApiOperation({ summary: '[Admin] Yêu cầu SOS bị gắn cờ cần chú ý (admin_attention)' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getFlaggedSosRequests(@Query('page') page?: number, @Query('limit') limit?: number) {
    const { page: pg, limit: lm } = parseAdminPagination(page, limit);
    return this.adminService.getFlaggedSosRequests(pg, lm);
  }

  @Get('sos-backup')
  @ApiOperation({
    summary: '[Admin] R12: Nhật ký SOS đầy đủ (mọi yêu cầu, kể cả đã xử lý / đã thay thợ / đã hủy)',
  })
  @ApiQuery({ name: 'status', required: false, description: 'Lọc theo trạng thái SOS' })
  @ApiQuery({ name: 'helper_id', required: false, description: 'Lọc theo thợ gốc (user_id)' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getSosBackupHistory(
    @Query('status') status?: string,
    @Query('helper_id') helperId?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    const { page: pg, limit: lm } = parseAdminPagination(page, limit);
    return this.adminService.getSosBackupHistory(
      status || undefined,
      helperId || undefined,
      pg,
      lm,
    );
  }

  @Patch('sos-backup/:id/resolve')
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] A09: Xử lý và gỡ cờ admin_attention cho yêu cầu SOS' })
  async resolveFlaggedSos(
    @Param('id') id: string,
    @Body() dto: AdminResolveSosDto,
    @CurrentUser() adminUser: any,
  ) {
    const adminId = adminUser?.sub || adminUser?._id || adminUser?.id;
    return this.adminService.resolveFlaggedSos(id, dto.note, adminId, adminUser);
  }

  @Get('helper-penalty-events')
  @ApiOperation({ summary: '[Admin] Sổ sự kiện phạt hủy đơn của thợ' })
  @ApiQuery({ name: 'helper_id', required: false })
  @ApiQuery({ name: 'status', required: false, description: 'active | waived' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getHelperPenaltyEvents(
    @Query('helper_id') helperId?: string,
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    const { page: pg, limit: lm } = parseAdminPagination(page, limit);
    return this.adminService.getHelperPenaltyEvents(helperId, status, pg, lm);
  }

  @Post('helper-penalty-events/:id/waive')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      '[Admin] Miễn 1 sự kiện phạt — sự kiện chuyển waived và điểm thợ được tính lại không còn sự kiện này (idempotent)',
  })
  async waivePenaltyEvent(
    @CurrentUser() adminUser: any,
    @Param('id') id: string,
    @Body() dto: AdminWaivePenaltyDto,
  ) {
    return this.adminService.waivePenaltyEvent(adminUser.sub, id, dto.reason, adminUser);
  }
}
