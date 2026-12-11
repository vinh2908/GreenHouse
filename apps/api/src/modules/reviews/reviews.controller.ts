import {
  Controller,
  Get,
  Optional,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
} from 'class-validator';
import { ReviewsService } from './reviews.service';
import { AdminAuditService } from '../admin/admin-audit.service';
import {
  CreateReviewDto,
  HelperReplyDto,
  AppealReviewDto,
  ResolveAppealDto,
  SetReviewVisibilityDto,
} from './dto/review.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AdminAccess, Roles } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { UserRole } from '@homemate/types';

class BulkReviewVisibilityDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  review_ids: string[];

  @ApiProperty()
  @IsBoolean()
  is_hidden: boolean;

  @ApiProperty()
  @IsOptional()
  @IsString()
  reason?: string;
}

@ApiTags('Reviews')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('reviews')
export class ReviewsController {
  constructor(
    private readonly reviewsService: ReviewsService,
    @Optional() private readonly adminAuditService?: AdminAuditService,
  ) {}

  // ─── Customer: Create review ───────────────────────────────────────────────

  @Post()
  @ApiOperation({ summary: '[Customer] Đánh giá công việc đã hoàn thành' })
  async createReview(@CurrentUser() user: { sub: string }, @Body() dto: CreateReviewDto) {
    return this.reviewsService.createReview(user.sub, dto);
  }

  // ─── Helper: Reply to review ───────────────────────────────────────────────

  @Patch(':id/reply')
  @ApiOperation({ summary: '[Helper] Phản hồi đánh giá' })
  async replyToReview(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: HelperReplyDto,
  ) {
    return this.reviewsService.replyToReview(user.sub, id, dto);
  }

  // ─── Admin: Reply / hide / delete ───────────────────────────────────────────

  @Patch('admin/:id/reply')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] Phản hồi đánh giá thay mặt nền tảng' })
  async adminReply(
    @Param('id') id: string,
    @Body() dto: HelperReplyDto,
    @CurrentUser() adminUser: any,
  ) {
    const res = await this.reviewsService.adminReplyToReview(id, dto.reply);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'review.reply',
      targetType: 'review',
      targetId: id,
      afterSummary: { admin_reply: dto.reply },
    });
    return res;
  }

  @Delete('admin/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] Xoá đánh giá' })
  async adminDelete(@Param('id') id: string, @CurrentUser() adminUser: any) {
    const res = await this.reviewsService.adminDeleteReview(id);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'review.delete',
      targetType: 'review',
      targetId: id,
      afterSummary: { deleted: true },
    });
    return res;
  }

  @Post('admin/bulk-visibility')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] Ẩn hoặc hiện hàng loạt đánh giá' })
  async bulkVisibility(@Body() dto: BulkReviewVisibilityDto, @CurrentUser() adminUser: any) {
    const res = await this.reviewsService.bulkSetVisibility(dto.review_ids, dto.is_hidden);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'review.bulk_visibility',
      targetType: 'review',
      targetId: dto.review_ids.join(','),
      targetLabel: `${dto.is_hidden ? 'Ẩn' : 'Hiện'} ${res.updated_count} đánh giá`,
      afterSummary: { updated_count: res.updated_count, is_hidden: dto.is_hidden },
      note: dto.reason,
    });
    return res;
  }

  // ─── B71: Helper kháng nghị đánh giá ────────────────────────────────────────

  @Post(':id/appeal')
  @ApiOperation({ summary: '[Helper] Kháng nghị 1 đánh giá (ghi lý do, gửi admin)' })
  async appealReview(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: AppealReviewDto,
  ) {
    return this.reviewsService.appealReview(user.sub, id, dto.reason);
  }

  // ─── B71: Admin quyết định kháng nghị ───────────────────────────────────────

  @Patch(':id/appeal')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] Quyết định kháng nghị: upheld (ẩn) / rejected (giữ)' })
  async resolveAppeal(
    @Param('id') id: string,
    @Body() dto: ResolveAppealDto,
    @CurrentUser() adminUser: any,
  ) {
    const res = await this.reviewsService.resolveAppeal(id, dto.decision);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'review.resolve_appeal',
      targetType: 'review',
      targetId: id,
      afterSummary: { appeal_status: dto.decision, is_hidden: (res as any).is_hidden },
    });
    return res;
  }

  // ─── B71: Admin ẩn/hiện đánh giá ───────────────────────────────────────────

  @Patch(':id/visibility')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] Ẩn/hiện đánh giá' })
  async setVisibility(
    @Param('id') id: string,
    @Body() dto: SetReviewVisibilityDto,
    @CurrentUser() adminUser: any,
  ) {
    const res = await this.reviewsService.setReviewVisibility(id, dto.hidden);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: dto.hidden ? 'review.hide' : 'review.show',
      targetType: 'review',
      targetId: id,
      afterSummary: { is_hidden: dto.hidden },
    });
    return res;
  }

  // ─── Get reviews for a helper (public) ────────────────────────────────────

  @Public()
  @Get('helpers/:helperId')
  @ApiOperation({ summary: 'Lấy danh sách đánh giá của một helper' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getHelperReviews(
    @Param('helperId') helperId: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.reviewsService.getHelperReviews(helperId, Number(page) || 1, Number(limit) || 10);
  }

  // ─── Get rating stats for a helper ────────────────────────────────────────

  @Public()
  @Get('helpers/:helperId/stats')
  @ApiOperation({ summary: 'Thống kê rating của helper' })
  async getHelperStats(@Param('helperId') helperId: string) {
    return this.reviewsService.getHelperRatingStats(helperId);
  }

  // ─── Get review for a specific job ────────────────────────────────────────

  @Get('jobs/:jobId')
  @ApiOperation({ summary: 'Lấy đánh giá của một công việc' })
  async getReviewByJob(@Param('jobId') jobId: string) {
    return this.reviewsService.getReviewByJob(jobId);
  }

  // ─── Customer: My reviews ─────────────────────────────────────────────────

  @Get('my')
  @ApiOperation({ summary: '[Customer] Đánh giá tôi đã viết' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getMyReviews(
    @CurrentUser() user: { sub: string },
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.reviewsService.getCustomerReviews(user.sub, Number(page) || 1, Number(limit) || 10);
  }

  // ─── Admin: All reviews ────────────────────────────────────────────────────

  @Get('admin/all')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: '[Admin] Tất cả đánh giá trong hệ thống' })
  @ApiQuery({ name: 'min_rating', required: false, type: Number })
  @ApiQuery({ name: 'max_rating', required: false, type: Number })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'appeal_status', required: false, type: String })
  @ApiQuery({ name: 'search', required: false, type: String })
  @ApiQuery({ name: 'is_hidden', required: false, type: String })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  async getAllReviews(
    @Query('min_rating') minRating?: number,
    @Query('max_rating') maxRating?: number,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('appeal_status') appealStatus?: string,
    @Query('search') search?: string,
    @Query('is_hidden') isHidden?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reviewsService.getAllReviews(
      minRating ? Number(minRating) : undefined,
      maxRating ? Number(maxRating) : undefined,
      Number(page) || 1,
      Number(limit) || 20,
      appealStatus,
      search,
      isHidden,
      from,
      to,
    );
  }
}
