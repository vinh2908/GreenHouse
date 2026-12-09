import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Query,
  HttpCode,
  HttpStatus,
  GoneException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JobsService } from './jobs.service';
import {
  CreateJobDto,
  CreateSosJobDto,
  RebookJobDto,
  SelectHelperDto,
  CompleteJobDto,
  ReviewJobDto,
  CancelJobDto,
  UpdateJobDto,
  OpenDisputeDto,
  ResolveDisputeDto,
  ProposeAmendmentDto,
  RespondAmendmentDto,
  InviteTeamMemberDto,
  RespondTeamInvitationDto,
  CreateWarrantyDto,
} from './dto/job.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Jobs')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  // ─── Customer: Create job ─────────────────────────────────────────────────

  @Post()
  @ApiOperation({ summary: '[Customer] Đăng yêu cầu công việc' })
  async createJob(@CurrentUser() user: { sub: string }, @Body() dto: CreateJobDto) {
    return this.jobsService.createJob(user.sub, dto);
  }

  // ─── Customer: Đặt lại từ đơn đã hoàn thành ───────────────────────────────

  @Post('rebook/:sourceJobId')
  @ApiOperation({
    summary: '[Customer] Đặt lại việc từ đơn đã hoàn thành hoặc đã hết hạn (1 chạm)',
  })
  async rebookJob(
    @CurrentUser() user: { sub: string },
    @Param('sourceJobId') sourceJobId: string,
    @Body() dto: RebookJobDto,
  ) {
    return this.jobsService.rebookJob(user.sub, sourceJobId, dto);
  }

  // ─── Customer: Mở công khai đơn đang gửi riêng ────────────────────────────

  @Patch(':jobId/release-offer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer] Mở công khai đơn đang ưu tiên cho thợ yêu thích' })
  async releaseOffer(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.releasePrivateOffer(user.sub, jobId);
  }

  // ─── Customer: Create SOS Emergency Job ───────────────────────────────────

  @Post('sos')
  @ApiOperation({ summary: '[Customer] Đăng yêu cầu cứu hộ khẩn cấp SOS' })
  async createSosJob(@CurrentUser() user: { sub: string }, @Body() dto: CreateSosJobDto) {
    return this.jobsService.createSosJob(user.sub, dto);
  }

  // ─── Helper: Accept SOS Job Immediately ───────────────────────────────────

  @Post(':id/sos-accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Nhận cứu hộ khẩn cấp SOS ngay lập tức' })
  async acceptSosJob(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.jobsService.acceptSosJob(user.sub, id);
  }

  // ─── Customer: Get own jobs ───────────────────────────────────────────────

  @Get('my')
  @ApiOperation({ summary: '[Customer] Lấy danh sách job của tôi' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getMyJobs(
    @CurrentUser() user: { sub: string },
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.jobsService.getCustomerJobs(user.sub, status, page, limit);
  }

  // ─── Helper: Available job feed ───────────────────────────────────────────

  @Get('available')
  @ApiOperation({ summary: '[Helper] Xem danh sách job có thể nhận' })
  @ApiQuery({ name: 'service_id', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getAvailableJobs(
    @CurrentUser() user: { sub: string },
    @Query('service_id') serviceId?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('lat') lat?: number,
    @Query('lng') lng?: number,
  ) {
    await this.jobsService.requireVerifiedHelper(user.sub);
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    return this.jobsService.getAvailableJobs(
      user.sub,
      serviceId,
      safePage,
      safeLimit,
      lat ? Number(lat) : undefined,
      lng ? Number(lng) : undefined,
    );
  }

  @Get('skipped')
  @ApiOperation({ summary: '[Helper] Danh sách các đơn đã bỏ qua' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'lat', required: false, type: Number })
  @ApiQuery({ name: 'lng', required: false, type: Number })
  async getSkippedJobs(
    @CurrentUser() user: { sub: string },
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('lat') lat?: number,
    @Query('lng') lng?: number,
  ) {
    await this.jobsService.requireVerifiedHelper(user.sub);
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    return this.jobsService.getSkippedJobs(
      user.sub,
      safePage,
      safeLimit,
      lat ? Number(lat) : undefined,
      lng ? Number(lng) : undefined,
    );
  }

  // ─── Helper: Own jobs ─────────────────────────────────────────────────────

  @Get('helper/my')
  @ApiOperation({ summary: '[Helper] Xem lịch sử công việc của tôi' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getHelperJobs(
    @CurrentUser() user: { sub: string },
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.jobsService.getHelperJobs(user.sub, status, page, limit);
  }

  // ─── Bản đồ nhu cầu (Roadmap Phase 2 — Feature 15) ──────────────────────
  // LƯU Ý: route tĩnh 'demand-map' phải đứng trước ':jobId'

  @Get('demand-map')
  @ApiOperation({ summary: '[Helper] Bản đồ nhu cầu: số đơn đang mở theo quận/thành phố' })
  @ApiQuery({ name: 'service_id', required: false, description: 'Lọc theo dịch vụ cụ thể' })
  async getDemandMap(
    @CurrentUser() user?: { sub: string },
    @Query('service_id') serviceId?: string,
  ) {
    return this.jobsService.getDemandMap(user?.sub, serviceId);
  }

  // ─── Team jobs / Đơn nhóm (Roadmap Phase 1 — Feature 5) ─────────────────
  // LƯU Ý: route 'team/invitations' phải đứng trước ':jobId'

  @Get('team/invitations')
  @ApiOperation({ summary: '[Helper] Lời mời vào nhóm đang chờ của tôi' })
  async getMyTeamInvitations(@CurrentUser() user: { sub: string }) {
    return this.jobsService.getMyTeamInvitations(user.sub);
  }

  @Get(':jobId/team/candidates')
  @ApiOperation({ summary: '[Lead] Danh sách thợ khả dụng để mời vào nhóm' })
  async getTeamCandidates(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.getTeamCandidates(jobId, user.sub);
  }

  @Post(':jobId/team/invite')
  @ApiOperation({ summary: '[Lead] Mời thợ vào nhóm với tỉ lệ chia tiền công' })
  async inviteTeamMember(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
    @Body() dto: InviteTeamMemberDto,
  ) {
    return this.jobsService.inviteTeamMember(jobId, user.sub, dto);
  }

  @Patch(':jobId/team/respond')
  @ApiOperation({ summary: '[Helper] Chấp nhận / từ chối lời mời vào nhóm' })
  async respondTeamInvitation(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
    @Body() dto: RespondTeamInvitationDto,
  ) {
    return this.jobsService.respondTeamInvitation(jobId, user.sub, dto.action);
  }

  // ─── Get job detail ───────────────────────────────────────────────────────

  @Get(':jobId')
  @ApiOperation({ summary: 'Xem chi tiết job' })
  @ApiQuery({ name: 'lat', required: false, type: Number })
  @ApiQuery({ name: 'lng', required: false, type: Number })
  @ApiQuery({ name: 'refresh_route', required: false, type: String })
  async getJob(
    @Param('jobId') jobId: string,
    @CurrentUser() user: { sub: string; roles: string[] },
    // B2: GPS thật + buộc tính lại tuyến — nút "Bấm thử lại" ở màn chi tiết thợ
    // gửi kèm để server tính lại từ vị trí hiện tại thay vì vị trí đã lưu cũ.
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
    @Query('refresh_route') refreshRoute?: string,
  ) {
    return this.jobsService.getJobForUser(jobId, user.sub, user.roles ?? [], {
      lat: lat != null && lat !== '' ? Number(lat) : undefined,
      lng: lng != null && lng !== '' ? Number(lng) : undefined,
      refreshRoute: refreshRoute === '1' || refreshRoute === 'true',
    });
  }

  @Patch(':jobId')
  @ApiOperation({ summary: 'Cập nhật thông tin & vị trí job (khách hàng)' })
  async updateJob(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
    @Body() dto: UpdateJobDto,
  ) {
    return this.jobsService.updateJob(user.sub, jobId, dto);
  }

  // R7 item 3: nút "Gửi lại cho thợ gần đây" trên banner đơn quá giờ hẹn.
  @Post(':jobId/rebroadcast')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer] Gửi lại đơn đang mở cho thợ gần đây' })
  async rebroadcastJob(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.rebroadcastJob(user.sub, jobId);
  }

  // ─── Get quotes for job (legacy read-only, hides old PENDING quotes) ────

  @Get(':jobId/quotes')
  @ApiOperation({ summary: 'Xem danh sách báo giá cũ của job (chỉ giữ lịch sử đơn đã chốt)' })
  async getQuotes(
    @Param('jobId') jobId: string,
    @CurrentUser() user: { sub: string; active_role: string },
  ) {
    return this.jobsService.getJobQuotes(jobId, user.sub, user.active_role);
  }

  // ─── Deprecated Quote Endpoints (410 Gone — R24+R25) ─────────────────────

  @Post(':jobId/quotes/:quoteId/reject')
  @HttpCode(HttpStatus.GONE)
  @ApiOperation({ summary: '[Deprecated 410] Từ chối báo giá đã được gỡ bỏ' })
  async rejectQuote() {
    throw new GoneException(
      'Tính năng báo giá đã được gỡ bỏ và thay thế bằng cơ chế nhận đơn trực tiếp và tính giá tự động theo hạng thợ.',
    );
  }

  @Post(':jobId/quotes')
  @HttpCode(HttpStatus.GONE)
  @ApiOperation({ summary: '[Deprecated 410] Gửi báo giá đã được gỡ bỏ' })
  async submitQuote() {
    throw new GoneException(
      'Tính năng báo giá đã được gỡ bỏ và thay thế bằng cơ chế nhận đơn trực tiếp (Nhận đơn) và tính giá tự động theo hạng thợ.',
    );
  }

  @Post(':jobId/quotes/withdraw')
  @HttpCode(HttpStatus.GONE)
  @ApiOperation({ summary: '[Deprecated 410] Rút báo giá đã được gỡ bỏ' })
  async withdrawQuote() {
    throw new GoneException(
      'Tính năng báo giá đã được gỡ bỏ. Vui lòng dùng endpoint rút nhận đơn (POST /jobs/:jobId/accept/withdraw).',
    );
  }

  @Post(':jobId/select-quote')
  @HttpCode(HttpStatus.GONE)
  @ApiOperation({ summary: '[Deprecated 410] Chọn báo giá đã được gỡ bỏ' })
  async selectQuote() {
    throw new GoneException(
      'Tính năng chọn báo giá đã được gỡ bỏ. Vui lòng dùng endpoint chọn thợ trong Top 3 (POST /jobs/:jobId/select-helper).',
    );
  }

  // ─── Direct Helper Acceptance & Top 3 Ranking (R24+R25) ──────────────────

  @Post(':jobId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Bấm Nhận đơn trực tiếp (không cần nhập báo giá)' })
  async acceptJob(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.acceptJob(user.sub, jobId);
  }

  @Post(':jobId/register-interest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] R44: Đăng ký nhận đơn để tham gia đợt ghép 30s (Hungarian)' })
  async registerInterest(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.registerInterest(user.sub, jobId);
  }

  @Delete(':jobId/register-interest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] R44: Hủy đăng ký nhận đơn trước khi đợt ghép gán thợ' })
  async unregisterInterest(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.unregisterInterest(user.sub, jobId);
  }

  @Post(':jobId/accept/withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Rút lại lượt nhận đơn khi khách chưa chọn' })
  async withdrawAcceptancePost(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
  ) {
    return this.jobsService.withdrawAcceptance(user.sub, jobId);
  }

  @Delete(':jobId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Rút lại lượt nhận đơn (DELETE)' })
  async withdrawAcceptanceDelete(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
  ) {
    return this.jobsService.withdrawAcceptance(user.sub, jobId);
  }

  @Get(':jobId/top-helpers')
  @ApiOperation({
    summary: '[Customer/Helper] Lấy Top 3 thợ theo hạng (Premium/Plus/Thường) kèm giá tính sẵn',
  })
  async getTopHelpers(
    @Param('jobId') jobId: string,
    @CurrentUser() user: { sub: string; active_role: string },
  ) {
    return this.jobsService.getTopHelpersForJob(jobId, user.sub, user.active_role);
  }

  @Post(':jobId/select-helper')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer] Chọn thợ từ Top 3 → tính giá công thức & tạo hợp đồng' })
  async selectHelper(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
    @Body() dto: SelectHelperDto,
  ) {
    return this.jobsService.selectHelperFromTop3(user.sub, jobId, dto);
  }

  // ─── Customer: Tạo đơn bảo hành 1 chạm (Feature 9) ────────────────────────

  @Post(':jobId/warranty')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer] Tạo đơn bảo hành miễn phí từ đơn đã hoàn thành còn hạn' })
  async createWarrantyJob(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
    @Body() dto?: CreateWarrantyDto,
  ) {
    return this.jobsService.createWarrantyJob(user.sub, jobId, dto);
  }

  // ─── Helper: Nhận việc trực tiếp với giá cam kết ─────────────────────────

  @Post(':jobId/accept-fixed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Nhận việc ngay với giá cam kết (không cần báo giá)' })
  async acceptFixedPrice(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.acceptFixedPrice(user.sub, jobId);
  }

  // ─── Get contract & Contract Amendments ───────────────────────────────────

  @Get(':jobId/contract')
  @ApiOperation({ summary: 'Xem hợp đồng số của job' })
  async getContract(
    @CurrentUser() user: { sub: string; roles?: string[] },
    @Param('jobId') jobId: string,
  ) {
    return this.jobsService.getContract(jobId, user.sub, user.roles?.includes('admin') ?? false);
  }

  @Post(':jobId/contract/amendments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Đề xuất phụ lục phát sinh vật tư / chi phí' })
  async proposeAmendment(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
    @Body() dto: ProposeAmendmentDto,
  ) {
    return this.jobsService.proposeContractAmendment(user.sub, jobId, dto);
  }

  @Patch(':jobId/contract/amendments/:amendmentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer] Đồng ý hoặc từ chối phụ lục phát sinh chi phí' })
  async respondAmendment(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
    @Param('amendmentId') amendmentId: string,
    @Body() dto: RespondAmendmentDto,
  ) {
    return this.jobsService.respondContractAmendment(user.sub, jobId, amendmentId, dto);
  }

  // ─── Helper: Status transitions ───────────────────────────────────────────

  @Patch(':jobId/on-the-way')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Xác nhận đang trên đường đến' })
  async onTheWay(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.helperOnTheWay(user.sub, jobId);
  }

  @Patch(':jobId/arrived')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Xác nhận đã đến nơi' })
  async arrived(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.helperArrived(user.sub, jobId);
  }

  @Patch(':jobId/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Bắt đầu làm việc' })
  async startJob(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.startJob(user.sub, jobId);
  }

  @Patch(':jobId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Hoàn thành công việc + upload ảnh' })
  async completeJob(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
    @Body() dto: CompleteJobDto,
  ) {
    return this.jobsService.completeByHelper(user.sub, jobId, dto);
  }

  @Post(':jobId/confirm-cash')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Xác nhận đã nhận tiền mặt từ khách hàng' })
  async confirmCashPayment(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.confirmCashPayment(user.sub, jobId);
  }

  // ─── Customer: Approve completion ─────────────────────────────────────────

  @Patch(':jobId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer] Nghiệm thu + đánh giá helper' })
  async approveCompletion(
    @CurrentUser() user: { sub: string },
    @Param('jobId') jobId: string,
    @Body() dto: ReviewJobDto,
  ) {
    return this.jobsService.approveCompletion(user.sub, jobId, dto);
  }

  // ─── Dispute & Admin Resolution ───────────────────────────────────────────

  @Post(':jobId/dispute')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer/Helper] Mở khiếu nại / báo sự cố nghiệm thu' })
  async openDispute(
    @CurrentUser() user: { sub: string; active_role: string },
    @Param('jobId') jobId: string,
    @Body() dto: OpenDisputeDto,
  ) {
    return this.jobsService.openDispute(user.sub, user.active_role, jobId, dto);
  }

  @Patch(':jobId/resolve-dispute')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Phân xử tranh chấp & hoàn tiền / giải ngân' })
  async resolveDispute(
    @CurrentUser() user: { sub: string; roles?: string[] },
    @Param('jobId') jobId: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.jobsService.resolveDispute(
      user.sub,
      Boolean(user.roles?.includes('admin')),
      jobId,
      dto,
    );
  }

  // ─── Cancel ───────────────────────────────────────────────────────────────
  // F15: chỉ giữ 1 route hủy duy nhất (PATCH /jobs/:jobId/cancel) — các route
  // trùng POST /cancel, POST/PATCH /cancel-request đã xóa.

  @Patch(':jobId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hủy job hoặc gửi yêu cầu hủy đơn' })
  async cancelJob(
    @CurrentUser() user: { sub: string; active_role: string; roles?: string[] },
    @Param('jobId') jobId: string,
    @Body() dto: CancelJobDto,
  ) {
    const effectiveRole = user.roles?.includes('admin') ? 'admin' : user.active_role;
    return this.jobsService.cancelJob(user.sub, effectiveRole, jobId, dto);
  }

  // ─── F3: Helper Reject / Dismiss Open Job ───────────────────────────────────

  @Post(':jobId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Bỏ qua / từ chối đơn hàng đang mở' })
  async rejectJob(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.rejectJob(user.sub, jobId);
  }

  @Post(':jobId/unreject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Hoàn tác bỏ qua đơn hàng (hiện lại đơn)' })
  async unrejectJob(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.jobsService.unrejectJob(user.sub, jobId);
  }
}
