'use client';

import { useState } from 'react';
import {
  AdminService,
  useAdminServices,
  useCreateServiceCategory,
  useSaveService,
  useServiceCategories,
  useToggleService,
} from '@/hooks/use-admin';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorRetry,
  Input,
  Loading,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';
import { formatVND } from '@/lib/utils';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

type Draft = {
  id?: string;
  name: string;
  slug: string;
  description: string;
  category_id: string;
  price_range_min: string;
  price_range_max: string;
  platform_fee_percent: string;
  pricing_model: 'quote' | 'fixed';
  fixed_price: string;
};

const EMPTY: Draft = {
  name: '',
  slug: '',
  description: '',
  category_id: '',
  price_range_min: '0',
  price_range_max: '0',
  platform_fee_percent: '15',
  pricing_model: 'quote',
  fixed_price: '0',
};

const slugify = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const errorMessage = (err: unknown) => {
  const msg = (
    err as { response?: { data?: { message?: string; error?: { details?: string[] } } } }
  )?.response?.data;
  return msg?.error?.details?.join(', ') || msg?.message || 'Có lỗi xảy ra';
};

export default function ServicesPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const { data: services, isLoading, isError, refetch } = useAdminServices();
  const { data: categories } = useServiceCategories();
  const save = useSaveService();
  const toggle = useToggleService();
  const createCategory = useCreateServiceCategory();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [newCategory, setNewCategory] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const edit = (s: AdminService) => {
    setFormError(null);
    setDraft({
      id: s._id,
      name: s.name,
      slug: s.slug,
      description: s.description ?? '',
      category_id: s.category_id?._id ?? '',
      price_range_min: String(s.price_range_min || s.base_price_min || 0),
      price_range_max: String(s.price_range_max || s.base_price_max || 0),
      platform_fee_percent: String(s.platform_fee_percent ?? 15),
      pricing_model: s.pricing_model === 'fixed' ? 'fixed' : 'quote',
      fixed_price: String(s.fixed_price ?? 0),
    });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const { id, category_id, description, ...rest } = draft;

    const minVal = Number(rest.price_range_min) || 0;
    const maxVal = Number(rest.price_range_max) || 0;
    if (minVal > maxVal && maxVal > 0) {
      setFormError('Giá thấp nhất không được lớn hơn giá cao nhất');
      return;
    }
    if (rest.pricing_model === 'fixed' && (Number(rest.fixed_price) || 0) <= 0) {
      setFormError('Giá cam kết phải lớn hơn 0₫ khi chọn mô hình Giá cam kết');
      return;
    }
    setFormError(null);

    save.mutate(
      {
        id,
        ...rest,
        // Existing services may point to a missing category; only send one when chosen.
        ...(category_id ? { category_id } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
        price_range_min: minVal,
        price_range_max: maxVal,
        base_price_min: minVal,
        base_price_max: maxVal,
        platform_fee_percent: Number(rest.platform_fee_percent),
        pricing_model: rest.pricing_model,
        fixed_price: Number(rest.fixed_price) || 0,
      },
      { onSuccess: () => setDraft(null) },
    );
  };

  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft(d => (d ? { ...d, [key]: e.target.value } : d));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Dịch vụ</h1>
          <p className="text-muted-foreground">
            Bật/tắt dịch vụ, chỉnh khoảng giá và phí nền tảng áp dụng cho báo giá mới
          </p>
        </div>
        {!readOnlyAdmin && (
          <Button onClick={() => setDraft({ ...EMPTY, category_id: categories?.[0]?._id ?? '' })}>
            + Thêm dịch vụ
          </Button>
        )}
      </div>

      {draft && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{draft.id ? 'Sửa dịch vụ' : 'Dịch vụ mới'}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Tên"
                value={draft.name}
                onChange={e =>
                  setDraft(d =>
                    d
                      ? {
                          ...d,
                          name: e.target.value,
                          slug: d.id ? d.slug : slugify(e.target.value),
                        }
                      : d,
                  )
                }
                required
              />
              <Input label="Slug" value={draft.slug} onChange={set('slug')} required />
              <div className="sm:col-span-2">
                <Input
                  label="Mô tả"
                  value={draft.description}
                  onChange={set('description')}
                  required={!draft.id}
                />
              </div>
              <Select
                label="Danh mục"
                value={draft.category_id}
                onChange={set('category_id')}
                options={[
                  { value: '', label: draft.id ? '(giữ nguyên)' : '— Chọn danh mục —' },
                  ...(categories ?? []).map(c => ({ value: c._id, label: c.name })),
                ]}
              />
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Hoặc tạo danh mục mới"
                    value={newCategory}
                    onChange={e => setNewCategory(e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!newCategory.trim() || createCategory.isPending}
                  onClick={() =>
                    createCategory.mutate(
                      { name: newCategory.trim(), slug: slugify(newCategory) },
                      {
                        onSuccess: res => {
                          setNewCategory('');
                          const created = (res.data as { data?: { _id: string } }).data;
                          if (created?._id)
                            setDraft(d => (d ? { ...d, category_id: created._id } : d));
                        },
                      },
                    )
                  }
                >
                  Tạo
                </Button>
              </div>
              <Input
                label="Giá thấp nhất (₫)"
                type="number"
                min={0}
                value={draft.price_range_min}
                onChange={set('price_range_min')}
              />
              <Input
                label="Giá cao nhất (₫)"
                type="number"
                min={0}
                value={draft.price_range_max}
                onChange={set('price_range_max')}
              />
              <Input
                label="Phí nền tảng (%)"
                type="number"
                min={0}
                max={50}
                value={draft.platform_fee_percent}
                onChange={set('platform_fee_percent')}
              />
              <Select
                label="Mô hình giá"
                value={draft.pricing_model}
                onChange={e =>
                  setDraft(d =>
                    d ? { ...d, pricing_model: e.target.value as 'quote' | 'fixed' } : d,
                  )
                }
                options={[
                  { value: 'quote', label: 'Báo giá — thợ gửi giá, khách chọn' },
                  { value: 'fixed', label: 'Giá cam kết — giá cố định, thợ nhận việc ngay' },
                ]}
              />
              {draft.pricing_model === 'fixed' && (
                <Input
                  label="Giá cam kết (₫)"
                  type="number"
                  min={0}
                  value={draft.fixed_price}
                  onChange={set('fixed_price')}
                />
              )}
              {formError && <p className="text-sm text-destructive sm:col-span-2">{formError}</p>}
              {!draft.id && !draft.category_id && (
                <p className="text-xs text-amber-600 sm:col-span-2">
                  * Vui lòng chọn hoặc tạo danh mục trước khi lưu
                </p>
              )}
              {(save.error || createCategory.error) && (
                <p className="text-sm text-destructive sm:col-span-2">
                  {errorMessage(save.error || createCategory.error)}
                </p>
              )}
              <div className="flex gap-2 sm:col-span-2">
                <Button
                  type="submit"
                  disabled={save.isPending || (!draft.id && !draft.category_id)}
                >
                  {save.isPending ? 'Đang lưu…' : 'Lưu'}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
                  Hủy
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="overflow-x-auto rounded-lg border bg-card">
        {isLoading ? (
          <Loading />
        ) : isError ? (
          <ErrorRetry message="Không thể tải danh sách dịch vụ" onRetry={() => refetch()} />
        ) : !services?.length ? (
          <EmptyState message="Chưa có dịch vụ nào" />
        ) : (
          <Table className="min-w-[650px]">
            <TableHeader>
              <TableRow>
                <TableHead>Dịch vụ</TableHead>
                <TableHead>Khoảng giá</TableHead>
                <TableHead>Phí</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {services.map(s => (
                <TableRow key={s._id}>
                  <TableCell>
                    <p className="font-medium">{s.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {s.category_id?.name ?? 'Chưa có danh mục'} · {s.slug}
                    </p>
                  </TableCell>
                  <TableCell className="text-sm">
                    {s.pricing_model === 'fixed' ? (
                      <span className="font-semibold text-emerald-700">
                        Giá cam kết: {formatVND(s.fixed_price ?? 0)}
                      </span>
                    ) : s.base_price && s.base_price > 0 ? (
                      <span className="font-semibold text-slate-900">
                        {formatVND(s.base_price)}
                        {s.pricing_unit === 'hour'
                          ? '/giờ'
                          : s.pricing_unit === 'kg'
                            ? '/kg'
                            : s.pricing_unit === 'device'
                              ? '/máy'
                              : s.pricing_unit === 'eye'
                                ? '/mắt'
                                : '/ca'}
                      </span>
                    ) : (
                      <>
                        {formatVND(s.price_range_min || s.base_price_min || 0)} –{' '}
                        {formatVND(s.price_range_max || s.base_price_max || 0)}
                      </>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{s.platform_fee_percent ?? 15}%</TableCell>
                  <TableCell>
                    <Badge variant={s.status === 'active' ? 'success' : 'secondary'}>
                      {s.status === 'active' ? 'Đang bật' : 'Đã tắt'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {!readOnlyAdmin && (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => edit(s)}>
                          Sửa
                        </Button>
                        <Button
                          size="sm"
                          variant={s.status === 'active' ? 'ghost' : 'secondary'}
                          disabled={toggle.isPending}
                          onClick={() =>
                            toggle.mutate({
                              id: s._id,
                              status: s.status === 'active' ? 'inactive' : 'active',
                            })
                          }
                        >
                          {s.status === 'active' ? 'Tắt' : 'Bật'}
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
