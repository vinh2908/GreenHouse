'use client';

import { useState } from 'react';
import { useAuditLogs, AdminAuditLogItem } from '@/hooks/use-admin';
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
  Pagination,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';
import { DateRangeFilter, DateRangeValue } from '@/components/common/date-range-filter';
import { formatDateTime } from '@/lib/utils';

const TARGET_TYPE_OPTIONS = [
  { value: '', label: 'Tất cả đối tượng' },
  { value: 'user', label: 'Người dùng' },
  { value: 'helper', label: 'Thợ & e-KYC' },
  { value: 'job', label: 'Đơn hàng' },
  { value: 'withdrawal', label: 'Rút tiền' },
  { value: 'service', label: 'Dịch vụ' },
  { value: 'voucher', label: 'Mã giảm giá' },
  { value: 'loyalty', label: 'Điểm Loyalty' },
  { value: 'notification', label: 'Thông báo' },
  { value: 'review', label: 'Đánh giá' },
  { value: 'monthly_contract', label: 'Hợp đồng tháng' },
  { value: 'claim', label: 'Bồi thường bảo hiểm' },
  { value: 'sos', label: 'SOS & Điểm phạt' },
  { value: 'matching', label: 'Ghép thợ Hungarian' },
  { value: 'setting', label: 'Cài đặt hệ thống' },
];

const ACTION_OPTIONS = [
  { value: '', label: 'Tất cả loại thao tác' },
  { value: 'helper.kyc_approve', label: 'Duyệt e-KYC thợ' },
  { value: 'helper.kyc_reject', label: 'Từ chối e-KYC thợ' },
  { value: 'user.suspend', label: 'Đình chỉ tài khoản' },
  { value: 'user.bulk_suspend', label: 'Đình chỉ hàng loạt' },
  { value: 'user.activate', label: 'Kích hoạt tài khoản' },
  { value: 'user.delete', label: 'Xóa mềm tài khoản' },
  { value: 'user.restore', label: 'Khôi phục tài khoản' },
  { value: 'user.admin_level', label: 'Đổi phân quyền Admin' },
  { value: 'job.update_status', label: 'Đổi trạng thái đơn' },
  { value: 'job.refund', label: 'Hoàn tiền đơn hàng' },
  { value: 'job.assign_helper', label: 'Gán thợ thủ công' },
  { value: 'job.repair_stuck', label: 'Sửa đơn kẹt' },
  { value: 'withdrawal.approve', label: 'Duyệt rút tiền' },
  { value: 'withdrawal.reject', label: 'Từ chối rút tiền' },
  { value: 'service.create', label: 'Tạo dịch vụ' },
  { value: 'service.update', label: 'Cập nhật dịch vụ' },
  { value: 'service.status', label: 'Bật/tắt dịch vụ' },
  { value: 'voucher.create', label: 'Tạo voucher' },
  { value: 'voucher.update', label: 'Sửa voucher' },
  { value: 'voucher.toggle', label: 'Bật/tắt voucher' },
  { value: 'voucher.delete', label: 'Xóa voucher' },
  { value: 'loyalty.adjust', label: 'Điều chỉnh điểm Loyalty' },
  { value: 'notification.send', label: 'Gửi thông báo' },
  { value: 'review.visibility', label: 'Ẩn/hiện đánh giá' },
  { value: 'review.bulk_visibility', label: 'Ẩn/hiện đánh giá hàng loạt' },
  { value: 'review.delete', label: 'Xóa đánh giá' },
  { value: 'matching.batch', label: 'Chạy ghép thợ hàng loạt' },
  { value: 'sheets.sync', label: 'Đồng bộ Google Sheets' },
  { value: 'settings.update', label: 'Cập nhật cài đặt hệ thống' },
];

const ACTION_LABELS = Object.fromEntries(
  ACTION_OPTIONS.filter(o => o.value).map(o => [o.value, o.label]),
);

const TARGET_LABELS = Object.fromEntries(
  TARGET_TYPE_OPTIONS.filter(o => o.value).map(o => [o.value, o.label]),
);

function formatJsonSummary(obj?: Record<string, unknown> | null): string {
  if (!obj || Object.keys(obj).length === 0) return '—';
  try {
    return JSON.stringify(obj, null, 2);
  } catch {
    return '—';
  }
}

export default function AuditLogsPage() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [targetType, setTargetType] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeValue>({ preset: 'all' });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [inspecting, setInspecting] = useState<AdminAuditLogItem | null>(null);

  const { data, isLoading, isError, refetch } = useAuditLogs({
    search: search || undefined,
    action: action || undefined,
    target_type: targetType || undefined,
    from: dateRange.from,
    to: dateRange.to,
    page,
    limit,
  });

  const logs = data?.logs ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Nhật ký thao tác hệ thống</h1>
        <p className="text-muted-foreground">
          {isLoading
            ? 'Đang tải nhật ký...'
            : `Lưu vết mọi thao tác thay đổi dữ liệu của quản trị viên (${(data?.total ?? 0).toLocaleString('vi-VN')} bản ghi)`}
        </p>
      </div>

      {/* Filters */}
      <div className="space-y-3">
        <form
          onSubmit={e => {
            e.preventDefault();
            setSearch(searchInput.trim());
            setPage(1);
          }}
          className="flex flex-wrap gap-3"
        >
          <div className="flex-1 min-w-[220px]">
            <Input
              placeholder="Tìm theo tên/SĐT admin, đối tượng, mã ID, ghi chú..."
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
            />
          </div>
          <Select
            options={TARGET_TYPE_OPTIONS}
            value={targetType}
            onChange={e => {
              setTargetType(e.target.value);
              setPage(1);
            }}
            className="w-48"
          />
          <Select
            options={ACTION_OPTIONS}
            value={action}
            onChange={e => {
              setAction(e.target.value);
              setPage(1);
            }}
            className="w-56"
          />
          <Button type="submit" variant="outline">
            Tìm kiếm
          </Button>
          {(search || action || targetType || dateRange.preset !== 'all') && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSearch('');
                setSearchInput('');
                setAction('');
                setTargetType('');
                setDateRange({ preset: 'all' });
                setPage(1);
              }}
            >
              Xóa bộ lọc
            </Button>
          )}
        </form>

        <DateRangeFilter
          value={dateRange}
          onChange={next => {
            setDateRange(next);
            setPage(1);
          }}
        />
      </div>

      {/* Table */}
      <div className="rounded-lg border bg-card overflow-hidden max-w-full">
        {isLoading ? (
          <Loading />
        ) : isError ? (
          <ErrorRetry message="Không thể tải nhật ký thao tác hệ thống" onRetry={() => refetch()} />
        ) : logs.length === 0 ? (
          <EmptyState message="Chưa có bản ghi nhật ký nào phù hợp bộ lọc." />
        ) : (
          <>
            <div className="overflow-x-auto w-full">
              <Table className="min-w-[820px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Thời gian</TableHead>
                    <TableHead>Người thực hiện</TableHead>
                    <TableHead>Thao tác</TableHead>
                    <TableHead>Đối tượng</TableHead>
                    <TableHead>Ghi chú / Tóm tắt</TableHead>
                    <TableHead className="text-right">Chi tiết</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logs.map(log => (
                    <TableRow key={log._id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {formatDateTime(log.created_at)}
                      </TableCell>
                      <TableCell>
                        <p className="text-sm font-medium">{log.admin_name}</p>
                        {log.admin_phone && (
                          <p className="text-xs text-muted-foreground font-mono">
                            {log.admin_phone}
                          </p>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{ACTION_LABELS[log.action] || log.action}</Badge>
                        <p className="text-[11px] font-mono text-muted-foreground mt-0.5">
                          {log.action}
                        </p>
                      </TableCell>
                      <TableCell>
                        <p className="text-sm font-medium">
                          {log.target_label || log.target_id || '—'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {TARGET_LABELS[log.target_type] || log.target_type}
                          {log.target_id ? ` · #${log.target_id.slice(-8)}` : ''}
                        </p>
                      </TableCell>
                      <TableCell className="text-sm max-w-[240px]">
                        <p className="line-clamp-2 text-muted-foreground">{log.note || '—'}</p>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" onClick={() => setInspecting(log)}>
                          Xem trước/sau
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Pagination
              page={page}
              totalPages={data?.total_pages ?? 1}
              total={data?.total}
              limit={limit}
              onLimitChange={nextLimit => {
                setLimit(nextLimit);
                setPage(1);
              }}
              onPageChange={setPage}
            />
          </>
        )}
      </div>

      {/* Detail modal */}
      {inspecting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-2xl max-h-[85vh] overflow-y-auto">
            <CardHeader className="flex flex-row items-center justify-between border-b">
              <div>
                <CardTitle>{ACTION_LABELS[inspecting.action] || inspecting.action}</CardTitle>
                <p className="text-xs text-muted-foreground mt-1">
                  {inspecting.admin_name} ({inspecting.admin_phone}) ·{' '}
                  {formatDateTime(inspecting.created_at)}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setInspecting(null)}>
                Đóng
              </Button>
            </CardHeader>
            <CardContent className="space-y-4 pt-4 text-sm">
              <div>
                <p className="text-xs font-semibold uppercase text-muted-foreground">Đối tượng</p>
                <p>
                  {TARGET_LABELS[inspecting.target_type] || inspecting.target_type}:{' '}
                  <b>{inspecting.target_label || inspecting.target_id}</b>
                </p>
              </div>
              {inspecting.note && (
                <div>
                  <p className="text-xs font-semibold uppercase text-muted-foreground">Ghi chú</p>
                  <p>{inspecting.note}</p>
                </div>
              )}
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold uppercase text-muted-foreground mb-1">
                    Giá trị trước (tóm tắt)
                  </p>
                  <pre className="rounded-md bg-muted p-3 text-xs overflow-x-auto max-h-60">
                    {formatJsonSummary(inspecting.before_summary)}
                  </pre>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase text-muted-foreground mb-1">
                    Giá trị sau (tóm tắt)
                  </p>
                  <pre className="rounded-md bg-muted p-3 text-xs overflow-x-auto max-h-60">
                    {formatJsonSummary(inspecting.after_summary)}
                  </pre>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
