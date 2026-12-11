'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import {
  AdminMonthlyContract,
  useAdminMonthlyContracts,
  useAdminApproveMonthlyContract,
  useAdminCancelMonthlyContract,
  useAdminEndMonthlyContract,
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
import { formatDate, formatDateTime, formatVND } from '@/lib/utils';
import { PromptDialog } from '@/components/common/prompt-dialog';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

const STATUS_MAP: Record<
  string,
  { label: string; variant: 'default' | 'secondary' | 'success' | 'destructive' | 'outline' }
> = {
  pending: { label: 'Chờ thợ duyệt', variant: 'secondary' },
  pending_helper: { label: 'Chờ thợ duyệt', variant: 'secondary' },
  active: { label: 'Đang hiệu lực', variant: 'success' },
  rejected: { label: 'Đã từ chối', variant: 'destructive' },
  cancelled: { label: 'Đã hủy', variant: 'destructive' },
  ended: { label: 'Đã kết thúc', variant: 'outline' },
};

export default function AdminMonthlyContractsPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeValue>({ preset: 'all' });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);

  const { data, isLoading, isError, refetch } = useAdminMonthlyContracts({
    status: statusFilter === 'all' ? undefined : statusFilter,
    search: search || undefined,
    from: dateRange.from,
    to: dateRange.to,
    page,
    limit,
  });

  const contracts = data?.contracts ?? [];

  // B106: xác nhận bằng PromptDialog thay cho hộp thoại confirm của trình duyệt.
  const [confirmContract, setConfirmContract] = useState<{
    id: string;
    title: string;
    action: 'approve' | 'cancel' | 'end';
  } | null>(null);

  // B3: admin duyệt / hủy / kết thúc hợp đồng tháng
  const approveMutation = useAdminApproveMonthlyContract();
  const cancelMutation = useAdminCancelMonthlyContract();
  const endMutation = useAdminEndMonthlyContract();

  // B12 + ADM-M3: Xem chấm công & quyết toán của hợp đồng theo tháng
  const [viewingContract, setViewingContract] = useState<AdminMonthlyContract | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  });

  const { data: attendanceData, isLoading: attendanceLoading } = useQuery({
    queryKey: ['admin', 'monthly-contract-attendance', viewingContract?._id, selectedMonth],
    queryFn: async () => {
      const res = await apiClient.get(
        `/monthly-contracts/${viewingContract?._id}/attendance?month=${selectedMonth}`,
      );
      return res.data.data;
    },
    enabled: !!viewingContract?._id,
  });

  const { data: settlementData, isLoading: settlementLoading } = useQuery({
    queryKey: ['admin', 'monthly-contract-settlement', viewingContract?._id, selectedMonth],
    queryFn: async () => {
      const res = await apiClient.get(
        `/monthly-contracts/${viewingContract?._id}/settlement?month=${selectedMonth}`,
      );
      return res.data.data;
    },
    enabled: !!viewingContract?._id,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Hợp đồng tháng & Chấm công</h1>
          <p className="text-sm text-muted-foreground">
            Danh sách hợp đồng giúp việc định kỳ theo tháng & xem lịch chấm công thợ
          </p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <form
            onSubmit={e => {
              e.preventDefault();
              setSearch(searchInput.trim());
              setPage(1);
            }}
            className="flex gap-2"
          >
            <Input
              placeholder="Tìm tiêu đề, khách, thợ..."
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              className="w-56"
            />
            <Button type="submit" variant="outline" size="sm">
              Tìm
            </Button>
          </form>
          <div className="w-44">
            <Select
              value={statusFilter}
              onChange={e => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'Tất cả trạng thái' },
                { value: 'pending', label: 'Chờ thợ duyệt' },
                { value: 'active', label: 'Đang hiệu lực' },
                { value: 'rejected', label: 'Đã từ chối' },
                { value: 'ended', label: 'Đã kết thúc' },
                { value: 'cancelled', label: 'Đã hủy' },
              ]}
            />
          </div>
        </div>
      </div>

      <DateRangeFilter
        value={dateRange}
        onChange={next => {
          setDateRange(next);
          setPage(1);
        }}
      />

      <Card>
        <CardHeader>
          <CardTitle>
            Danh sách Hợp đồng tháng ({isLoading ? 'Đang tải...' : (data?.total ?? 0)})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-12 flex justify-center">
              <Loading />
            </div>
          ) : isError ? (
            <ErrorRetry
              message="Không thể tải danh sách hợp đồng tháng. Vui lòng thử lại."
              onRetry={() => refetch()}
            />
          ) : !contracts.length ? (
            <EmptyState message="Không có hợp đồng tháng nào được tạo theo tiêu chí lọc này." />
          ) : (
            <div className="overflow-x-auto w-full">
              <Table className="min-w-[700px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Hợp đồng</TableHead>
                    <TableHead>Khách hàng</TableHead>
                    <TableHead>Thợ phụ trách</TableHead>
                    <TableHead>Lương tháng</TableHead>
                    <TableHead>Khung giờ</TableHead>
                    <TableHead>Trạng thái</TableHead>
                    <TableHead>Ngày tạo</TableHead>
                    <TableHead>Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contracts.map(c => {
                    const st = STATUS_MAP[c.status] ?? {
                      label: c.status,
                      variant: 'secondary' as const,
                    };
                    return (
                      <TableRow key={c._id}>
                        <TableCell>
                          <button
                            onClick={() => setViewingContract(c)}
                            className="text-left font-semibold text-primary hover:underline"
                          >
                            {c.title}
                          </button>
                          <p className="text-xs text-muted-foreground">
                            {formatDate(c.start_date)} –{' '}
                            {c.end_date ? formatDate(c.end_date) : 'Vô thời hạn'}
                          </p>
                        </TableCell>
                        <TableCell>
                          {c.customer_id ? (
                            <div>
                              <p className="font-medium">{c.customer_id.full_name || 'Khách'}</p>
                              <p className="text-xs text-muted-foreground">{c.customer_id.phone}</p>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {c.helper_id ? (
                            <div>
                              <p className="font-medium">{c.helper_id.full_name || 'Thợ'}</p>
                              <p className="text-xs text-muted-foreground">{c.helper_id.phone}</p>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="font-bold text-emerald-600">
                          {formatVND(c.monthly_amount ?? c.monthly_salary ?? 0)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {c.time_start || c.schedule?.time_start || '08:00'} –{' '}
                          {c.time_end || c.schedule?.time_end || '12:00'}
                        </TableCell>
                        <TableCell>
                          <Badge variant={st.variant}>{st.label}</Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatDateTime(c.created_at)}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-1.5 min-w-[110px]">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-xs text-primary h-7 px-2 justify-start hover:bg-primary/10"
                              onClick={() => setViewingContract(c)}
                            >
                              Xem chấm công
                            </Button>
                            {c.status === 'pending' && !readOnlyAdmin && (
                              <Button
                                size="sm"
                                disabled={approveMutation.isPending}
                                onClick={() =>
                                  setConfirmContract({
                                    id: c._id,
                                    title: c.title,
                                    action: 'approve',
                                  })
                                }
                              >
                                Duyệt
                              </Button>
                            )}
                            {(c.status === 'pending' || c.status === 'active') &&
                              !readOnlyAdmin && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={cancelMutation.isPending}
                                  onClick={() =>
                                    setConfirmContract({
                                      id: c._id,
                                      title: c.title,
                                      action: 'cancel',
                                    })
                                  }
                                >
                                  Hủy
                                </Button>
                              )}
                            {c.status === 'active' && !readOnlyAdmin && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={endMutation.isPending}
                                onClick={() =>
                                  setConfirmContract({ id: c._id, title: c.title, action: 'end' })
                                }
                              >
                                Kết thúc
                              </Button>
                            )}
                            {c.status !== 'pending' && c.status !== 'active' && (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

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
        </CardContent>
      </Card>

      {confirmContract && (
        <PromptDialog
          title={
            confirmContract.action === 'approve'
              ? 'Duyệt hợp đồng'
              : confirmContract.action === 'cancel'
                ? 'Hủy hợp đồng'
                : 'Kết thúc hợp đồng'
          }
          message={
            confirmContract.action === 'approve'
              ? `Duyệt hợp đồng "${confirmContract.title}"?`
              : confirmContract.action === 'cancel'
                ? `Hủy hợp đồng "${confirmContract.title}"?`
                : `Kết thúc hợp đồng "${confirmContract.title}"?`
          }
          confirmLabel={
            confirmContract.action === 'approve'
              ? 'Duyệt'
              : confirmContract.action === 'cancel'
                ? 'Hủy'
                : 'Kết thúc'
          }
          requireInput={false}
          onSubmit={() => {
            const target = confirmContract;
            setConfirmContract(null);
            if (target.action === 'approve') {
              approveMutation.mutate(target.id);
            } else if (target.action === 'cancel') {
              cancelMutation.mutate({ id: target.id });
            } else {
              endMutation.mutate({ id: target.id });
            }
          }}
          onClose={() => setConfirmContract(null)}
        />
      )}

      {/* B12: Modal xem chi tiết hợp đồng & chấm công */}
      {viewingContract && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-card p-6 shadow-xl border space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h3 className="text-lg font-bold">{viewingContract.title}</h3>
                <p className="text-xs text-muted-foreground">
                  Thời hạn: {formatDate(viewingContract.start_date)} –{' '}
                  {viewingContract.end_date ? formatDate(viewingContract.end_date) : 'Vô thời hạn'}
                </p>
              </div>
              <Badge
                variant={STATUS_MAP[viewingContract.status]?.variant ?? ('secondary' as const)}
              >
                {STATUS_MAP[viewingContract.status]?.label ?? viewingContract.status}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm bg-muted/30 p-3 rounded-lg">
              <div>
                <span className="text-xs text-muted-foreground block">Khách hàng:</span>
                <span className="font-semibold">
                  {viewingContract.customer_id?.full_name || '—'}
                </span>
                <span className="text-xs text-muted-foreground block">
                  {viewingContract.customer_id?.phone}
                </span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground block">Thợ:</span>
                <span className="font-semibold">{viewingContract.helper_id?.full_name || '—'}</span>
                <span className="text-xs text-muted-foreground block">
                  {viewingContract.helper_id?.phone}
                </span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground block">Lương tháng:</span>
                <span className="font-bold text-emerald-600">
                  {formatVND(viewingContract.monthly_amount ?? viewingContract.monthly_salary ?? 0)}
                </span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground block">Khung giờ làm việc:</span>
                <span className="font-medium">
                  {viewingContract.time_start || viewingContract.schedule?.time_start
                    ? `${viewingContract.time_start || viewingContract.schedule?.time_start} – ${viewingContract.time_end || viewingContract.schedule?.time_end || '—'}`
                    : viewingContract.time_end || viewingContract.schedule?.time_end
                      ? `— – ${viewingContract.time_end || viewingContract.schedule?.time_end}`
                      : '—'}
                </span>
              </div>
            </div>

            {/* ADM-M3: Thông tin quyết toán tháng */}
            <div className="border rounded-lg p-3 bg-muted/20 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Quyết toán tháng {selectedMonth}</span>
                {settlementData?.status === 'settled' ? (
                  <Badge variant="success">Đã chốt lương</Badge>
                ) : (
                  <Badge variant="warning">Chưa chốt lương</Badge>
                )}
              </div>
              {settlementLoading ? (
                <div className="py-2 flex justify-center">
                  <Loading />
                </div>
              ) : settlementData ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <span className="text-muted-foreground block">Lịch tháng:</span>
                    <span className="font-semibold">{settlementData.scheduled_days} buổi</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Đã xác nhận:</span>
                    <span className="font-semibold text-emerald-600">
                      {settlementData.strictly_confirmed_days ?? settlementData.confirmed_days} buổi
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Lương thực tính:</span>
                    <span className="font-semibold text-emerald-600">
                      {formatVND(settlementData.gross_amount ?? 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Thợ thực nhận:</span>
                    <span className="font-bold text-emerald-600">
                      {formatVND(settlementData.helper_receives ?? 0)}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-sm font-semibold">Lịch chấm công tháng</h4>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Tháng:</span>
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={e => e.target.value && setSelectedMonth(e.target.value)}
                    className="text-xs rounded border border-input bg-background px-2 py-1"
                  />
                </div>
              </div>
              {attendanceLoading ? (
                <div className="py-6 flex justify-center">
                  <Loading />
                </div>
              ) : !attendanceData?.scheduled_dates?.length ? (
                <EmptyState message={`Chưa có lịch chấm công nào cho tháng ${selectedMonth}.`} />
              ) : (
                <div className="border rounded-lg overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Ngày</TableHead>
                        <TableHead>Thợ điểm danh</TableHead>
                        <TableHead>Khách xác nhận</TableHead>
                        <TableHead>Trạng thái</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {attendanceData.scheduled_dates.map((dateStr: string) => {
                        const rec = (attendanceData.records ?? []).find(
                          (r: any) => r.date === dateStr,
                        );
                        return (
                          <TableRow key={dateStr}>
                            <TableCell className="font-mono text-xs">{dateStr}</TableCell>
                            <TableCell className="text-xs">
                              {rec?.checkin_time ? (
                                <span className="text-emerald-600 font-medium">
                                  {rec.checkin_time}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell className="text-xs">
                              {rec?.customer_confirmed ? (
                                <Badge variant="success">Đã xác nhận</Badge>
                              ) : rec?.checkin_time ? (
                                <Badge variant="warning">Chờ khách duyệt</Badge>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell className="text-xs">
                              {rec?.status === 'confirmed' ? (
                                <span className="text-emerald-600 font-semibold">Có mặt</span>
                              ) : rec?.status === 'checked_in' ? (
                                <span className="text-amber-600 font-medium">Chờ khách duyệt</span>
                              ) : rec?.status === 'leave' ? (
                                <span className="text-amber-600 font-medium">Nghỉ phép</span>
                              ) : rec?.status === 'absent' ? (
                                <span className="text-destructive font-semibold">Vắng mặt</span>
                              ) : (
                                <span className="text-muted-foreground">Chưa đến lượt</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-2">
              <Button variant="outline" onClick={() => setViewingContract(null)}>
                Đóng
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
