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
import { ClaimsService } from './claims.service';
import { AdminAuditService } from '../admin/admin-audit.service';
import { CreateClaimDto, ReviewClaimDto } from './dto/claim.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AdminAccess, Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '@homemate/types';

// ─── Customer endpoints ───────────────────────────────────────────────────────

@ApiTags('Insurance Claims')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('claims')
export class ClaimsController {
  constructor(private readonly claimsService: ClaimsService) {}

  @Post()
  @ApiOperation({ summary: '[Customer] Gửi yêu cầu bồi thường bảo hiểm cho đơn đã hoàn thành' })
  async create(@CurrentUser() user: { sub: string }, @Body() dto: CreateClaimDto) {
    return this.claimsService.createClaim(user.sub, dto);
  }

  @Get('mine')
  @ApiOperation({ summary: '[Customer] Danh sách yêu cầu bồi thường của tôi' })
  async mine(@CurrentUser() user: { sub: string }) {
    return this.claimsService.getMyClaims(user.sub);
  }

  @Get('job/:jobId')
  @ApiOperation({ summary: '[Customer] Yêu cầu bồi thường mới nhất của 1 đơn (null nếu chưa có)' })
  async forJob(@CurrentUser() user: { sub: string }, @Param('jobId') jobId: string) {
    return this.claimsService.getClaimForJob(user.sub, jobId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết yêu cầu bồi thường (người thuộc đơn hoặc admin)' })
  async detail(@CurrentUser() user: { sub: string; roles?: string[] }, @Param('id') id: string) {
    return this.claimsService.getClaim(id, user);
  }
}

// ─── Admin endpoints ──────────────────────────────────────────────────────────

@ApiTags('Admin Insurance Claims')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/claims')
export class AdminClaimsController {
  constructor(
    private readonly claimsService: ClaimsService,
    @Optional() private readonly adminAuditService?: AdminAuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: '[Admin] Danh sách yêu cầu bồi thường bảo hiểm' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'from', required: false })
  @ApiQuery({ name: 'to', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async list(
    @Query('status') status?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.claimsService.adminList(
      status,
      Number(page) || 1,
      Number(limit) || 20,
      search,
      from,
      to,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: '[Admin] Chi tiết yêu cầu bồi thường (kèm đơn + khách)' })
  async detail(@Param('id') id: string) {
    return this.claimsService.adminGet(id);
  }

  @Patch(':id/review')
  @AdminAccess('write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '[Admin] Xử lý yêu cầu: start_review / approve (chi trả vào ví khách) / reject',
  })
  async review(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: ReviewClaimDto) {
    const res = await this.claimsService.adminReview(user.sub, id, dto);
    await this.adminAuditService?.record({
      actor: user,
      action: `claim.${dto.action}`,
      targetType: 'claim',
      targetId: id,
      afterSummary: {
        status: (res as any)?.status,
        approved_amount: (res as any)?.approved_amount,
      },
      note: dto.note,
    });
    return res;
  }
}
