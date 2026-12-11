import {
  Controller,
  Get,
  Optional,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ServicesService } from './services.service';
import { AdminAuditService } from '../admin/admin-audit.service';
import {
  CreateServiceDto,
  CreateServiceCategoryDto,
  UpdateServiceDto,
  UpdateServiceStatusDto,
} from './dto/service.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminAccess, Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Public } from '../../common/decorators/public.decorator';
import { UserRole } from '@homemate/types';

@ApiTags('Services')
@Controller('services')
export class ServicesController {
  constructor(
    private readonly servicesService: ServicesService,
    @Optional() private readonly adminAuditService?: AdminAuditService,
  ) {}

  // ─── Public endpoints ─────────────────────────────────────────────────────

  @Public()
  @Get('categories')
  @ApiOperation({ summary: 'Lấy danh sách danh mục dịch vụ' })
  async getCategories() {
    return this.servicesService.getAllCategories();
  }

  @Public()
  @Get()
  @ApiOperation({ summary: 'Lấy danh sách dịch vụ' })
  @ApiQuery({ name: 'category_id', required: false })
  @ApiQuery({ name: 'include_inactive', required: false, type: Boolean })
  async getAll(
    @Query('category_id') categoryId?: string,
    @Query('include_inactive') includeInactive?: string,
  ): Promise<any[]> {
    return this.servicesService.getAll(categoryId, includeInactive === 'true');
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Lấy chi tiết dịch vụ theo ID' })
  async getById(@Param('id') id: string) {
    return this.servicesService.getById(id);
  }

  // ─── Admin endpoints ──────────────────────────────────────────────────────

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @Post('categories')
  @ApiOperation({ summary: '[Admin] Tạo danh mục dịch vụ' })
  async createCategory(@Body() dto: CreateServiceCategoryDto, @CurrentUser() adminUser: any) {
    const res = await this.servicesService.createCategory(dto);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'category.create',
      targetType: 'category',
      targetId: String((res as any)._id ?? ''),
      targetLabel: (res as any).name ?? dto.name,
      afterSummary: { name: dto.name },
    });
    return res;
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @Post()
  @ApiOperation({ summary: '[Admin] Tạo dịch vụ mới' })
  async create(@Body() dto: CreateServiceDto, @CurrentUser() adminUser: any) {
    const res = await this.servicesService.create(dto);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'service.create',
      targetType: 'service',
      targetId: String((res as any)._id ?? ''),
      targetLabel: (res as any).name ?? dto.name,
      afterSummary: {
        name: dto.name,
        base_price: (dto as any).base_price,
        platform_fee_percent: (dto as any).platform_fee_percent,
      },
    });
    return res;
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @Put(':id')
  @ApiOperation({ summary: '[Admin] Cập nhật dịch vụ' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateServiceDto,
    @CurrentUser() adminUser: any,
  ) {
    const res = await this.servicesService.update(id, dto);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'service.update',
      targetType: 'service',
      targetId: id,
      targetLabel: (res as any)?.name ?? id,
      afterSummary: dto as any,
    });
    return res;
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @AdminAccess('write')
  @Patch(':id/status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '[Admin] Bật/tắt dịch vụ' })
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateServiceStatusDto,
    @CurrentUser() adminUser: any,
  ) {
    const res = await this.servicesService.updateStatus(id, dto.status);
    await this.adminAuditService?.record({
      actor: adminUser,
      action: 'service.toggle_status',
      targetType: 'service',
      targetId: id,
      targetLabel: (res as any)?.name ?? id,
      afterSummary: { status: dto.status },
    });
    return res;
  }
}
