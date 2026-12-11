import {
  Controller,
  Get,
  Optional,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PaymentsService } from './payments.service';
import { AdminAuditService } from '../admin/admin-audit.service';
import {
  MockPayJobDto,
  TopupWalletDto,
  RequestWithdrawalDto,
  ProcessWithdrawalDto,
} from './dto/payment.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AdminAccess, Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '@homemate/types';

@ApiTags('Payments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    @Optional() private readonly adminAuditService?: AdminAuditService,
  ) {}

  // ─── Wallet ───────────────────────────────────────────────────────────────

  @Get('wallet')
  @ApiOperation({ summary: 'Xem số dư ví' })
  async getWallet(@CurrentUser() user: { sub: string }) {
    return this.paymentsService.getWallet(user.sub);
  }

  @Post('wallet/topup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Nạp tiền vào ví ký quỹ (Thợ / Khách hàng)' })
  async topupWallet(@CurrentUser() user: { sub: string }, @Body() dto: TopupWalletDto) {
    return this.paymentsService.topupWallet(user.sub, dto.amount, dto.payment_method ?? 'vietqr');
  }

  // ─── Transactions ─────────────────────────────────────────────────────────

  @Get('transactions')
  @ApiOperation({ summary: 'Lịch sử giao dịch của tôi' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getTransactions(
    @CurrentUser() user: { sub: string },
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.paymentsService.getTransactions(user.sub, Number(page) || 1, Number(limit) || 20);
  }

  // ─── Earnings report (Feature 14) ─────────────────────────────────────────

  @Get('me/earnings-report')
  @ApiOperation({ summary: '[Helper] Báo cáo thu nhập tuần/tháng + mục tiêu (số liệu NET)' })
  async getEarningsReport(@CurrentUser() user: { sub: string }) {
    return this.paymentsService.getEarningsReport(user.sub);
  }

  // ─── Mock / Escrow payment ────────────────────────────────────────────────

  @Post('pay')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Thanh toán cho job (Escrow Online / Tiền mặt)' })
  async mockPayJob(@CurrentUser() user: { sub: string }, @Body() dto: MockPayJobDto) {
    return this.paymentsService.mockPayJob(user.sub, dto.job_id, 0, dto.payment_method);
  }

  // ─── Withdrawal ───────────────────────────────────────────────────────────

  @Post('withdraw')
  @ApiOperation({ summary: '[Helper] Yêu cầu rút tiền' })
  async requestWithdrawal(@CurrentUser() user: { sub: string }, @Body() dto: RequestWithdrawalDto) {
    return this.paymentsService.requestWithdrawal(user.sub, dto.amount, dto.bank_account);
  }

  @Get('withdrawals')
  @ApiOperation({ summary: '[Helper] Lịch sử rút tiền của tôi' })
  async getWithdrawals(@CurrentUser() user: { sub: string }) {
    return this.paymentsService.getWithdrawals(user.sub);
  }

  // ─── Admin: Manage withdrawals ────────────────────────────────────────────

  @Get('admin/withdrawals')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: '[Admin] Danh sách yêu cầu rút tiền' })
  @ApiQuery({ name: 'status', required: false, enum: ['pending', 'completed', 'rejected'] })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getAllWithdrawals(
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.paymentsService.getAllWithdrawals(
      status,
      Number(page) || 1,
      Number(limit) || 20,
      search,
      from,
      to,
    );
  }

  @Patch('admin/withdrawals/:id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @ApiOperation({ summary: '[Admin] Duyệt / từ chối yêu cầu rút tiền' })
  async processWithdrawal(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: ProcessWithdrawalDto,
  ) {
    const res = await this.paymentsService.processWithdrawal(
      id,
      dto.action,
      dto.admin_note,
      user.sub,
    );
    await this.adminAuditService?.record({
      actor: user,
      action: dto.action === 'approve' ? 'withdrawal.approve' : 'withdrawal.reject',
      targetType: 'withdrawal',
      targetId: id,
      targetLabel: `Rút tiền ${Number((res as any).amount ?? 0).toLocaleString('vi-VN')}₫`,
      beforeSummary: { status: 'pending' },
      afterSummary: { status: (res as any).status, amount: (res as any).amount },
      note: dto.admin_note,
    });
    return res;
  }

  // ─── Admin: All transactions ───────────────────────────────────────────────

  @Get('admin/transactions')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: '[Admin] Tất cả giao dịch' })
  @ApiQuery({
    name: 'type',
    required: false,
    enum: ['payment', 'earning', 'withdrawal', 'refund', 'commission', 'topup'],
  })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getAllTransactions(
    @Query('type') type?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.paymentsService.getAllTransactions(
      type,
      Number(page) || 1,
      Number(limit) || 20,
      search,
      status,
      from,
      to,
    );
  }
}
