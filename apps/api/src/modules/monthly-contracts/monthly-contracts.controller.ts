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
import { MonthlyContractsService } from './monthly-contracts.service';
import { AdminAuditService } from '../admin/admin-audit.service';
import {
  CreateMonthlyContractDto,
  RespondMonthlyContractDto,
  CancelMonthlyContractDto,
  EndMonthlyContractDto,
  ConfirmAttendanceDto,
  CreateLeaveRequestDto,
  RespondLeaveRequestDto,
  SettleMonthDto,
} from './dto/monthly-contract.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AdminAccess, Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '@homemate/types';

@ApiTags('Monthly Contracts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('monthly-contracts')
export class MonthlyContractsController {
  constructor(
    private readonly service: MonthlyContractsService,
    @Optional() private readonly adminAuditService?: AdminAuditService,
  ) {}

  @Get('admin/all')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: '[Admin] Lấy danh sách toàn bộ hợp đồng tháng' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async adminList(
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.adminListContracts(
      status,
      Number(page) || 1,
      Number(limit) || 20,
      search,
      from,
      to,
    );
  }

  @Patch('admin/:id/approve')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Duyệt hợp đồng tháng đang chờ' })
  async adminApprove(@Param('id') id: string, @CurrentUser() adminUser: any) {
    const res = await this.service.adminApprove(id);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'monthly_contract.approve',
      targetType: 'monthly_contract',
      targetId: id,
      afterSummary: { status: (res as any)?.status },
    });
    return res;
  }

  @Patch('admin/:id/cancel')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Hủy hợp đồng tháng' })
  async adminCancel(
    @Param('id') id: string,
    @Body() dto?: CancelMonthlyContractDto,
    @CurrentUser() adminUser?: any,
  ) {
    const res = await this.service.adminCancel(id, dto?.reason);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'monthly_contract.cancel',
      targetType: 'monthly_contract',
      targetId: id,
      afterSummary: { status: (res as any)?.status },
      note: dto?.reason,
    });
    return res;
  }

  @Patch('admin/:id/end')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Kết thúc hợp đồng tháng đang hiệu lực' })
  async adminEnd(
    @Param('id') id: string,
    @Body() dto?: EndMonthlyContractDto,
    @CurrentUser() adminUser?: any,
  ) {
    const res = await this.service.adminEnd(id, dto?.reason);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'monthly_contract.end',
      targetType: 'monthly_contract',
      targetId: id,
      afterSummary: { status: (res as any)?.status },
      note: dto?.reason,
    });
    return res;
  }

  @Post()
  @ApiOperation({ summary: '[Customer] Tạo hợp đồng giúp việc theo tháng (chờ thợ duyệt)' })
  async create(@CurrentUser() user: { sub: string }, @Body() dto: CreateMonthlyContractDto) {
    return this.service.createContract(user.sub, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Danh sách hợp đồng theo tháng của tôi' })
  @ApiQuery({ name: 'as', required: false, enum: ['customer', 'helper'] })
  async list(@CurrentUser() user: { sub: string }, @Query('as') as?: string) {
    return this.service.listMyContracts(user.sub, as === 'helper' ? 'helper' : 'customer');
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết hợp đồng theo tháng' })
  async detail(@CurrentUser() user: { sub: string; roles?: string[] }, @Param('id') id: string) {
    return this.service.getContract(user.sub, id, user.roles);
  }

  @Patch(':id/respond')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Đồng ý / từ chối hợp đồng' })
  async respond(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: RespondMonthlyContractDto,
  ) {
    return this.service.respond(user.sub, id, dto.accept, dto.reason);
  }

  @Patch(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hủy hợp đồng (khách hoặc thợ, khi đang chờ duyệt/đang hiệu lực)' })
  async cancel(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto?: CancelMonthlyContractDto,
  ) {
    return this.service.cancel(user.sub, id, dto?.reason);
  }

  @Patch(':id/end')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Kết thúc hợp đồng đang hiệu lực' })
  async end(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: EndMonthlyContractDto,
  ) {
    return this.service.end(user.sub, id, dto.reason);
  }

  @Post(':id/attendance/checkin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Điểm danh buổi hôm nay' })
  async checkin(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto?: { lat?: number; lng?: number },
  ) {
    return this.service.checkin(user.sub, id, dto);
  }

  @Get(':id/attendance')
  @ApiOperation({ summary: 'Điểm danh của 1 tháng + các ngày theo lịch (để vẽ lịch)' })
  @ApiQuery({ name: 'month', required: false, description: 'YYYY-MM' })
  async attendance(
    @CurrentUser() user: { sub: string; roles?: string[] },
    @Param('id') id: string,
    @Query('month') month?: string,
  ) {
    return this.service.getAttendance(user.sub, id, month, user.roles);
  }

  @Patch(':id/attendance/:date/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer] Xác nhận có mặt / đánh dấu vắng cho 1 ngày' })
  async confirm(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Param('date') date: string,
    @Body() dto: ConfirmAttendanceDto,
  ) {
    return this.service.confirmAttendance(user.sub, id, date, dto.approve);
  }

  @Post(':id/leave-requests')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Helper] Xin nghỉ 1 buổi trong tương lai' })
  async requestLeave(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: CreateLeaveRequestDto,
  ) {
    return this.service.requestLeave(user.sub, id, dto);
  }

  @Get(':id/leave-requests')
  @ApiOperation({ summary: 'Danh sách đơn xin nghỉ của hợp đồng' })
  async listLeave(@CurrentUser() user: { sub: string }, @Param('id') id: string) {
    return this.service.listLeaveRequests(user.sub, id);
  }

  @Patch(':id/leave-requests/:leaveId/respond')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer] Duyệt / từ chối đơn xin nghỉ' })
  async respondLeave(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Param('leaveId') leaveId: string,
    @Body() dto: RespondLeaveRequestDto,
  ) {
    return this.service.respondLeave(user.sub, id, leaveId, dto.approve);
  }

  @Get(':id/settlement')
  @ApiOperation({ summary: 'Tóm tắt chốt lương 1 tháng (preview hoặc đã chốt)' })
  @ApiQuery({ name: 'month', required: false, description: 'YYYY-MM' })
  async settlement(
    @CurrentUser() user: { sub: string; roles?: string[] },
    @Param('id') id: string,
    @Query('month') month?: string,
  ) {
    return this.service.getSettlement(user.sub, id, month, user.roles);
  }

  @Post(':id/settlement/settle')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Customer] Chốt lương tháng — cộng tiền vào ví thợ' })
  async settle(
    @CurrentUser() user: { sub: string },
    @Param('id') id: string,
    @Body() dto: SettleMonthDto,
  ) {
    return this.service.settle(user.sub, id, dto);
  }
}
