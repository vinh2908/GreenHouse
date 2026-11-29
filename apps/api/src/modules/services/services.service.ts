import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Service,
  ServiceDocument,
  ServiceCategory,
  ServiceCategoryDocument,
} from './schemas/service.schema';
import { CreateServiceDto, CreateServiceCategoryDto, UpdateServiceDto } from './dto/service.dto';
import { ServiceStatus } from '@homemate/types';

@Injectable()
export class ServicesService {
  constructor(
    @InjectModel(Service.name) private serviceModel: Model<ServiceDocument>,
    @InjectModel(ServiceCategory.name) private categoryModel: Model<ServiceCategoryDocument>,
  ) {}

  // ─── Categories ───────────────────────────────────────────────────────────

  async getAllCategories() {
    return this.categoryModel
      .find({ status: ServiceStatus.ACTIVE })
      .sort({ sort_order: 1, created_at: 1 })
      .exec();
  }

  async createCategory(dto: CreateServiceCategoryDto) {
    const existing = await this.categoryModel.findOne({ slug: dto.slug }).exec();
    if (existing) throw new ConflictException(`Slug '${dto.slug}' đã tồn tại`);
    return this.categoryModel.create(dto);
  }

  // ─── Services ─────────────────────────────────────────────────────────────

  async getAll(categoryId?: string, includeInactive = false): Promise<any[]> {
    const query: Record<string, unknown> = includeInactive ? {} : { status: ServiceStatus.ACTIVE };
    if (categoryId && categoryId !== 'undefined' && Types.ObjectId.isValid(categoryId)) {
      query['category_id'] = new Types.ObjectId(categoryId);
    }
    const services = await this.serviceModel
      .find(query)
      .populate('category_id', 'name slug icon')
      .sort({ name: 1 })
      .lean()
      .exec();

    return services.map(s => {
      const minP = s.base_price_min || s.price_range_min || 0;
      const maxP = s.base_price_max || s.price_range_max || 0;
      return {
        ...s,
        price_range_min: minP,
        price_range_max: maxP,
        base_price_min: minP,
        base_price_max: maxP,
      };
    });
  }

  async getById(id: string) {
    const service = await this.serviceModel
      .findById(id)
      .populate('category_id', 'name slug icon')
      .exec();
    if (!service) throw new NotFoundException('Dịch vụ không tồn tại');
    return service;
  }

  async getBySlug(slug: string) {
    const service = await this.serviceModel
      .findOne({ slug, status: ServiceStatus.ACTIVE })
      .populate('category_id', 'name slug icon')
      .exec();
    if (!service) throw new NotFoundException('Dịch vụ không tồn tại');
    return service;
  }

  async create(dto: CreateServiceDto) {
    const existing = await this.serviceModel.findOne({ slug: dto.slug }).exec();
    if (existing) throw new ConflictException(`Slug '${dto.slug}' đã tồn tại`);

    const category = await this.categoryModel.findById(dto.category_id).exec();
    if (!category) throw new NotFoundException('Danh mục không tồn tại');

    const hasMin = dto.base_price_min !== undefined || dto.price_range_min !== undefined;
    const hasMax = dto.base_price_max !== undefined || dto.price_range_max !== undefined;
    const minP = dto.base_price_min ?? dto.price_range_min ?? 0;
    // B09, H15 & K13(f): Nếu chỉ truyền min mà không truyền max -> maxP mặc định bằng minP để luồng tạo cũ vẫn chạy được.
    // Nếu có truyền max (kể cả max = 0) -> dùng max thật để bắt lỗi min > max.
    const maxP = hasMax ? (dto.base_price_max ?? dto.price_range_max ?? 0) : hasMin ? minP : 0;
    if (minP > maxP) {
      throw new BadRequestException('Giá tối thiểu không được lớn hơn giá tối đa');
    }
    const durMin = dto.estimated_duration_min;
    const durMax = dto.estimated_duration_max;
    if (durMin !== undefined && durMax !== undefined && durMin > durMax) {
      throw new BadRequestException(
        'Thời lượng ước tính tối thiểu không được lớn hơn thời lượng tối đa',
      );
    }
    if (dto.pricing_model === 'fixed') {
      const fixedPrice = dto.fixed_price ?? minP;
      if (!fixedPrice || fixedPrice <= 0) {
        throw new BadRequestException(
          'Dịch vụ giá cam kết bắt buộc phải có giá cố định lớn hơn 0₫',
        );
      }
    }

    return this.serviceModel.create({
      ...dto,
      base_price_min: minP,
      base_price_max: maxP,
      price_range_min: minP,
      price_range_max: maxP,
      category_id: new Types.ObjectId(dto.category_id),
    });
  }

  async update(id: string, dto: UpdateServiceDto) {
    const existing = await this.serviceModel.findById(id).exec();
    if (!existing) throw new NotFoundException('Dịch vụ không tồn tại');

    const updatePayload: any = { ...dto };
    if (dto.base_price_min !== undefined || dto.price_range_min !== undefined) {
      const minP = dto.base_price_min ?? dto.price_range_min;
      updatePayload.base_price_min = minP;
      updatePayload.price_range_min = minP;
    }
    if (dto.base_price_max !== undefined || dto.price_range_max !== undefined) {
      const maxP = dto.base_price_max ?? dto.price_range_max;
      updatePayload.base_price_max = maxP;
      updatePayload.price_range_max = maxP;
    }

    // B09 & H15: Kiểm tra chéo khoảng giá với dữ liệu hiện tại trong DB (xử lý cả khi update chỉ 1 trường và max = 0)
    const effectiveMin =
      updatePayload.base_price_min !== undefined
        ? updatePayload.base_price_min
        : (existing.base_price_min ?? existing.price_range_min ?? 0);
    const effectiveMax =
      updatePayload.base_price_max !== undefined
        ? updatePayload.base_price_max
        : (existing.base_price_max ?? existing.price_range_max ?? 0);

    if (effectiveMin > effectiveMax) {
      throw new BadRequestException('Giá tối thiểu không được lớn hơn giá tối đa');
    }

    const effectiveDurMin =
      updatePayload.estimated_duration_min !== undefined
        ? updatePayload.estimated_duration_min
        : existing.estimated_duration_min;
    const effectiveDurMax =
      updatePayload.estimated_duration_max !== undefined
        ? updatePayload.estimated_duration_max
        : existing.estimated_duration_max;
    if (
      effectiveDurMin !== undefined &&
      effectiveDurMax !== undefined &&
      effectiveDurMin > effectiveDurMax
    ) {
      throw new BadRequestException(
        'Thời lượng ước tính tối thiểu không được lớn hơn thời lượng tối đa',
      );
    }

    if (dto.pricing_model === 'fixed' && dto.fixed_price !== undefined && dto.fixed_price <= 0) {
      throw new BadRequestException('Dịch vụ giá cam kết bắt buộc phải có giá cố định lớn hơn 0₫');
    }

    const service = await this.serviceModel
      .findByIdAndUpdate(id, { $set: updatePayload }, { new: true, runValidators: true })
      .exec();
    return service!;
  }

  async updateStatus(id: string, status: ServiceStatus) {
    const service = await this.serviceModel.findByIdAndUpdate(id, { status }, { new: true }).exec();
    if (!service) throw new NotFoundException('Dịch vụ không tồn tại');
    return service;
  }

  // ─── Seeding ──────────────────────────────────────────────────────────────

  async seedDefaultServices() {
    const count = await this.categoryModel.countDocuments().exec();
    if (count > 0) return; // Already seeded

    const categories = await this.categoryModel.create([
      { name: 'Giúp việc theo giờ', slug: 'giup-viec-theo-gio', icon: 'clock', sort_order: 1 },
      { name: 'Giúp việc theo ngày', slug: 'giup-viec-theo-ngay', icon: 'calendar', sort_order: 2 },
      { name: 'Tổng vệ sinh nhà', slug: 'tong-ve-sinh-nha', icon: 'home', sort_order: 3 },
      { name: 'Giúp việc định kỳ', slug: 'giup-viec-dinh-ky', icon: 'repeat', sort_order: 4 },
      { name: 'Nấu ăn gia đình', slug: 'nau-an-gia-dinh', icon: 'chef-hat', sort_order: 5 },
    ]);

    await this.serviceModel.create([
      {
        category_id: categories[0]._id,
        name: 'Giúp việc theo giờ',
        slug: 'giup-viec-theo-gio',
        base_price: 75000, // R25: giá chuẩn hạng Thường
        pricing_unit: 'hour',
        description: 'Thuê người giúp việc theo số giờ linh hoạt.',
        price_range_min: 50000,
        price_range_max: 120000,
        estimated_duration_min: 2,
        estimated_duration_max: 8,
        platform_fee_percent: 15,
        tags: ['giup-viec', 'theo-gio'],
      },
      {
        category_id: categories[1]._id,
        name: 'Giúp việc theo ngày',
        slug: 'giup-viec-theo-ngay',
        base_price: 600000, // R25: giá chuẩn hạng Thường
        pricing_unit: 'package',
        description: 'Thuê người giúp việc trọn ngày (8 tiếng).',
        price_range_min: 350000,
        price_range_max: 700000,
        estimated_duration_min: 8,
        estimated_duration_max: 10,
        platform_fee_percent: 15,
        tags: ['giup-viec', 'theo-ngay'],
      },
      {
        category_id: categories[2]._id,
        name: 'Tổng vệ sinh nhà',
        slug: 'tong-ve-sinh-nha',
        base_price: 1000000, // R25: giá chuẩn hạng Thường
        pricing_unit: 'package',
        description: 'Vệ sinh toàn diện căn nhà.',
        price_range_min: 500000,
        price_range_max: 3000000,
        estimated_duration_min: 4,
        estimated_duration_max: 16,
        platform_fee_percent: 20,
        tags: ['ve-sinh', 'tong-ve-sinh'],
      },
      {
        category_id: categories[3]._id,
        name: 'Giúp việc định kỳ',
        slug: 'giup-viec-dinh-ky',
        base_price: 75000, // R25: giá chuẩn hạng Thường
        pricing_unit: 'hour',
        description: 'Đặt lịch hàng tuần hoặc hàng tháng.',
        price_range_min: 40000,
        price_range_max: 100000,
        estimated_duration_min: 2,
        estimated_duration_max: 8,
        platform_fee_percent: 15,
        tags: ['dinh-ky', 'hang-tuan'],
      },
      {
        category_id: categories[4]._id,
        name: 'Nấu ăn gia đình',
        slug: 'nau-an-gia-dinh',
        base_price: 80000, // R25: giá chuẩn hạng Thường
        pricing_unit: 'hour',
        description: 'Thuê người nấu bữa ăn tại nhà.',
        price_range_min: 80000,
        price_range_max: 200000,
        estimated_duration_min: 1,
        estimated_duration_max: 4,
        platform_fee_percent: 15,
        tags: ['nau-an', 'bep'],
      },
    ]);
  }
}
