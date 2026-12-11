'use client';

import { useEffect, useState } from 'react';
import {
  useAdminSettings,
  useUpdateAdminSettings,
  AdminRuntimeSettingItem,
} from '@/hooks/use-admin';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ErrorRetry,
  Input,
  Loading,
} from '@/components/ui';
import { formatDateTime } from '@/lib/utils';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

function RuntimeSection({ title, items }: { title: string; items: AdminRuntimeSettingItem[] }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base">{title}</CardTitle>
          <Badge variant="secondary">Chỉ đọc (Runtime)</Badge>
        </div>
      </CardHeader>
      <CardContent className="divide-y">
        {items.map(item => (
          <div key={item.key} className="py-3 first:pt-0 last:pb-0 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">{item.label}</span>
              <span className="text-sm font-semibold text-primary">{item.value}</span>
            </div>
            <p className="text-xs text-muted-foreground">{item.note}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export default function AdminSettingsPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const { data, isLoading, isError, refetch } = useAdminSettings();
  const updateSettings = useUpdateAdminSettings();

  const [maxCsvRows, setMaxCsvRows] = useState('5000');
  const [supportPhone, setSupportPhone] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [maintenanceBanner, setMaintenanceBanner] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );

  useEffect(() => {
    if (!data?.editable) return;
    setMaxCsvRows(String(data.editable.max_csv_export_rows ?? 5000));
    setSupportPhone(data.editable.support_phone_note ?? '');
    setSupportEmail(data.editable.support_email_note ?? '');
    setMaintenanceBanner(data.editable.maintenance_banner ?? '');
  }, [data]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyAdmin) return;
    setFeedback(null);
    const parsedMax = Number(maxCsvRows);
    if (!Number.isFinite(parsedMax) || parsedMax < 500 || parsedMax > 20000) {
      setFeedback({
        type: 'error',
        message: 'Giới hạn xuất CSV phải nằm trong khoảng 500 – 20.000 dòng.',
      });
      return;
    }

    updateSettings.mutate(
      {
        max_csv_export_rows: Math.trunc(parsedMax),
        support_phone_note: supportPhone.trim(),
        support_email_note: supportEmail.trim(),
        maintenance_banner: maintenanceBanner.trim(),
      },
      {
        onSuccess: () => {
          setFeedback({
            type: 'success',
            message: 'Đã lưu cài đặt hệ thống và ghi nhận vào Nhật ký thao tác.',
          });
        },
        onError: (err: any) => {
          setFeedback({
            type: 'error',
            message: err?.response?.data?.message || 'Không thể lưu cài đặt hệ thống.',
          });
        },
      },
    );
  };

  if (isLoading) return <Loading />;
  if (isError || !data) {
    return <ErrorRetry message="Không thể tải cài đặt hệ thống" onRetry={() => refetch()} />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Cài đặt hệ thống</h1>
        <p className="text-muted-foreground">
          Quản lý cấu hình vận hành cổng Admin và đối chiếu các tham số runtime đang chạy trên API
        </p>
      </div>

      {/* Editable Admin Settings */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Cài đặt cổng vận hành Admin</CardTitle>
              <p className="text-xs text-muted-foreground mt-1">
                Các thông số an toàn có thể chỉnh sửa trực tiếp; mọi thay đổi được lưu vào Nhật ký
                hệ thống
              </p>
            </div>
            {data.editable.updated_at && (
              <span className="text-xs text-muted-foreground">
                Cập nhật lần cuối: {formatDateTime(data.editable.updated_at)}
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <Input
                label="Giới hạn xuất CSV mỗi lần (500 – 20.000 dòng)"
                type="number"
                min={500}
                max={20000}
                value={maxCsvRows}
                onChange={e => setMaxCsvRows(e.target.value)}
                disabled={readOnlyAdmin}
              />
              <Input
                label="Hotline hỗ trợ vận hành (ghi chú)"
                placeholder="VD: 1900 xxxx"
                value={supportPhone}
                onChange={e => setSupportPhone(e.target.value)}
                disabled={readOnlyAdmin}
              />
              <Input
                label="Email hỗ trợ vận hành (ghi chú)"
                placeholder="VD: support@greenhouse.vn"
                value={supportEmail}
                onChange={e => setSupportEmail(e.target.value)}
                disabled={readOnlyAdmin}
              />
            </div>
            <Input
              label="Ghi chú / Thông báo vận hành nội bộ trên Admin"
              placeholder="Để trống nếu không có thông báo đặc biệt..."
              value={maintenanceBanner}
              onChange={e => setMaintenanceBanner(e.target.value)}
              disabled={readOnlyAdmin}
            />

            {feedback && (
              <div
                className={`rounded-lg border p-3 text-sm ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-destructive/10 text-destructive border-destructive/30'
                }`}
              >
                {feedback.message}
              </div>
            )}

            {readOnlyAdmin ? (
              <p className="text-xs text-muted-foreground">
                Tài khoản Quản trị viên chỉ xem không có quyền chỉnh sửa cài đặt.
              </p>
            ) : (
              <Button type="submit" disabled={updateSettings.isPending}>
                {updateSettings.isPending ? 'Đang lưu...' : 'Lưu cài đặt'}
              </Button>
            )}
          </form>
        </CardContent>
      </Card>

      {/* Read-only Runtime Config */}
      <div className="grid gap-4 lg:grid-cols-2">
        <RuntimeSection
          title="Giá, Hệ số hạng & Phí nền tảng"
          items={data.readonly_runtime.pricing_and_fees}
        />
        <RuntimeSection title="Ví & Thanh toán" items={data.readonly_runtime.wallet_and_payments} />
        <RuntimeSection
          title="Đặt đơn, Ghép thợ & SOS Backup"
          items={data.readonly_runtime.booking_and_matching}
        />
        <RuntimeSection
          title="Bảo mật & Loyalty"
          items={data.readonly_runtime.security_and_loyalty}
        />
      </div>
    </div>
  );
}
