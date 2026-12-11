import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@homemate/types';
import { AnalyticsService } from './analytics.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('summary')
  @ApiOperation({
    summary: '[Admin] Tóm tắt so sánh tháng này vs tháng trước (hỗ trợ lọc khoảng ngày)',
  })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getSummary(@Query('from') from?: string, @Query('to') to?: string) {
    return this.analyticsService.getSummary(from, to);
  }

  @Get('jobs-per-day')
  @ApiOperation({ summary: '[Admin] Số job theo ngày' })
  @ApiQuery({ name: 'days', required: false, type: Number })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getJobsPerDay(
    @Query('days') days?: number,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getJobsPerDay(Number(days) || 30, from, to);
  }

  @Get('jobs-by-status')
  @ApiOperation({ summary: '[Admin] Phân bố trạng thái job' })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getJobsByStatus(@Query('from') from?: string, @Query('to') to?: string) {
    return this.analyticsService.getJobsByStatus(from, to);
  }

  @Get('revenue-per-month')
  @ApiOperation({ summary: '[Admin] Doanh thu theo tháng' })
  @ApiQuery({ name: 'months', required: false, type: Number })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getRevenuePerMonth(
    @Query('months') months?: number,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getRevenuePerMonth(Number(months) || 6, from, to);
  }

  @Get('top-helpers')
  @ApiOperation({ summary: '[Admin] Top thợ theo số đơn hoàn thành' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getTopHelpers(
    @Query('limit') limit?: number,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getTopHelpers(Number(limit) || 10, from, to);
  }

  @Get('new-users-per-day')
  @ApiOperation({ summary: '[Admin] Người dùng mới theo ngày' })
  @ApiQuery({ name: 'days', required: false, type: Number })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getNewUsersPerDay(
    @Query('days') days?: number,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getNewUsersPerDay(Number(days) || 30, from, to);
  }

  @Get('rating-by-service')
  @ApiOperation({ summary: '[Admin] Điểm đánh giá trung bình theo dịch vụ' })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getRatingByService(@Query('from') from?: string, @Query('to') to?: string) {
    return this.analyticsService.getRatingByService(from, to);
  }

  @Get('report')
  @ApiOperation({ summary: '[Admin] Báo cáo tổng hợp theo khoảng ngày (tách khỏi Dashboard)' })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  async getReport(@Query('from') from?: string, @Query('to') to?: string) {
    return this.analyticsService.getReport(from, to);
  }

  @Get('export/csv')
  @ApiOperation({ summary: '[Admin] Xuất CSV báo cáo thống kê theo khoảng ngày' })
  async exportReportCsv(
    @Res() res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const result = await this.analyticsService.exportReportCsv(from, to);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.status(200).send(result.buffer);
  }
}
