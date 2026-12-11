'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Download, ShieldCheck } from 'lucide-react';
import { useAdminHelpers, useBulkSuspendUsers } from '@/hooks/use-admin';
import {
  Badge,
  Button,
  Input,
  Select,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  Loading,
  EmptyState,
  ErrorRetry,
  Pagination,
} from '@/components/ui';
import { DateRangeFilter, DateRangeValue } from '@/components/common/date-range-filter';
import { PromptDialog } from '@/components/common/prompt-dialog';
import { downloadCsvFromApi, formatDateTime } from '@/lib/utils';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

const STATUS_OPTIONS = [
  { value: '', label: 'Tất cả trạng thái e-KYC' },
  { value: 'unsubmitted', label: 'Chưa nộp hồ sơ' },
  { value: 'pending', label: 'Chờ duyệt' },
  { value: 'approved', label: 'Đã duyệt' },
  { value: 'rejected', label: 'Bị từ chối' },
];

const ONLINE_OPTIONS = [
  { value: '', label: 'Tất cả trực tuyến' },
  { value: 'online', label: 'Đang trực tuyến' },
  { value: 'busy', label: 'Đang bận' },
  { value: 'offline', label: 'Ngoại tuyến' },
];

const KYC_BADGE: Record<string, 'success' | 'danger' | 'warning' | 'secondary'> = {
  approved: 'success',
  pending: 'warning',
  rejected: 'danger',
  unsubmitted: 'secondary',
};

const KYC_VI: Record<string, string> = {
  approved: 'Đã duyệt',
  pending: 'Chờ duyệt',
  rejected: 'Từ chối',
  unsubmitted: 'Chưa nộp',
};

const HELPER_STATUS_BADGE: Record<string, 'success' | 'warning' | 'secondary'> = {
  online: 'success',
  busy: 'warning',
  offline: 'secondary',
};

const HELPER_STATUS_VI: Record<string, string> = {
  online: 'Đang trực tuyến',
  busy: 'Đang bận',
  offline: 'Ngoại tuyến',
};

interface AdminHelperRow {
  _id: string;
  user_id: {
    _id: string;
    full_name: string;
    phone: string;
    status?: string;
    is_deleted?: boolean;
  } | null;
  status: string;
  verification_status: string;
  rating?: number;
  average_rating?: number;
  completed_jobs?: number;
  total_completed?: number;
  performance_score?: number;
  created_at: string;
}

export default function HelpersPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [status, setStatus] = useState('');
  const [onlineStatus, setOnlineStatus] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeValue>({ preset: 'all' });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [bulkSuspendOpen, setBulkSuspendOpen] = useState(false);
  const [bulkSuspendError, setBulkSuspendError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useAdminHelpers({
    search: search || undefined,
    status: status || undefined,
    online_status: onlineStatus || undefined,
    from: dateRange.from,
    to: dateRange.to,
    page,
    limit,
  });

  const bulkSuspend = useBulkSuspendUsers();

  const helpers: AdminHelperRow[] = data?.helpers ?? [];
  const selectableHelpers = helpers.filter(
    h => h.user_id?._id && !h.user_id.is_deleted && h.user_id.status !== 'suspended',
  );
  const allVisibleSelected =
    selectableHelpers.length > 0 &&
    selectableHelpers.every(h => selectedUserIds.includes(h.user_id!._id));

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearch(searchInput.trim());
    setPage(1);
    setSelectedUserIds([]);
  };

  const handleExportCsv = async () => {
    setExporting(true);
    setFeedbackMsg(null);
    try {
      const res = await downloadCsvFromApi(
        '/admin/export/csv/helpers',
        {
          search: search || undefined,
          status: status || undefined,
          online_status: onlineStatus || undefined,
          from: dateRange.from,
          to: dateRange.to,
        },
        'tho-giup-viec.csv',
      );
      setFeedbackMsg(
        res.truncated
          ? `Cảnh báo: Kết quả có ${res.total.toLocaleString('vi-VN')} dòng, hệ thống xuất tối đa ${res.limit.toLocaleString('vi-VN')} dòng đầu tiên (${res.filename}).`
          : `Đã xuất ${res.count.toLocaleString('vi-VN')} bản ghi ra ${res.filename}.`,
      );
    } catch (err: any) {
      setFeedbackMsg(err?.response?.data?.message || 'Không thể xuất CSV đối tác thợ.');
    } finally {
      setExporting(false);
    }
  };

  const toggleSelect = (userId: string) => {
    setSelectedUserIds(prev =>
      prev.includes(userId) ? prev.filter(id => id !== userId) : [...prev, userId],
    );
  };

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedUserIds(prev =>
        prev.filter(id => !selectableHelpers.some(h => h.user_id?._id === id)),
      );
    } else {
      setSelectedUserIds(prev =>
        Array.from(new Set([...prev, ...selectableHelpers.map(h => h.user_id!._id)])),
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Đối tác Thợ & Giúp việc</h1>
          <p className="text-muted-foreground">
            {isLoading ? (
              'Đang tải số liệu...'
            ) : (
              <>
                Tổng cộng{' '}
                <span className="font-semibold text-foreground">
                  {(data?.total ?? 0).toLocaleString('vi-VN')}
                </span>{' '}
                đối tác thợ đang hoạt động
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectedUserIds.length > 0 && !readOnlyAdmin && (
            <Button
              variant="destructive"
              onClick={() => {
                setBulkSuspendError(null);
                setBulkSuspendOpen(true);
              }}
            >
              Đình chỉ hàng loạt ({selectedUserIds.length})
            </Button>
          )}
          <Button
            variant="outline"
            onClick={handleExportCsv}
            disabled={exporting}
            className="gap-2"
          >
            <Download className="h-4 w-4" />
            {exporting ? 'Đang xuất CSV...' : 'Xuất CSV'}
          </Button>
          <Link href="/helpers/kyc">
            <Button>
              <ShieldCheck className="mr-2 h-4 w-4" />
              Duyệt e-KYC
            </Button>
          </Link>
        </div>
      </div>

      {feedbackMsg && (
        <div className="rounded-lg border bg-card px-4 py-2.5 text-sm">{feedbackMsg}</div>
      )}

      {/* Filters */}
      <div className="space-y-3">
        <form onSubmit={handleSearch} className="flex gap-3 flex-wrap">
          <div className="flex-1 min-w-[200px]">
            <Input
              placeholder="Tìm kiếm tên, SĐT..."
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
            />
          </div>
          <Select
            options={STATUS_OPTIONS}
            value={status}
            onChange={e => {
              setStatus(e.target.value);
              setPage(1);
              setSelectedUserIds([]);
            }}
            className="w-52"
          />
          <Select
            options={ONLINE_OPTIONS}
            value={onlineStatus}
            onChange={e => {
              setOnlineStatus(e.target.value);
              setPage(1);
              setSelectedUserIds([]);
            }}
            className="w-48"
          />
          <Button type="submit" variant="outline">
            Tìm kiếm
          </Button>
          {(search || status || onlineStatus || dateRange.preset !== 'all') && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSearch('');
                setSearchInput('');
                setStatus('');
                setOnlineStatus('');
                setDateRange({ preset: 'all' });
                setPage(1);
                setSelectedUserIds([]);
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
            setSelectedUserIds([]);
          }}
        />
      </div>

      {/* Table */}
      <div className="rounded-lg border bg-card overflow-hidden max-w-full">
        {isLoading ? (
          <Loading />
        ) : isError ? (
          <ErrorRetry
            message="Không thể tải danh sách đối tác thợ. Vui lòng thử lại."
            onRetry={() => refetch()}
          />
        ) : !helpers.length ? (
          <EmptyState message="Không tìm thấy đối tác thợ nào" />
        ) : (
          <>
            <div className="overflow-x-auto w-full">
              <Table className="min-w-[820px]">
                <TableHeader>
                  <TableRow>
                    {!readOnlyAdmin && (
                      <TableHead className="w-10">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAll}
                          aria-label="Chọn tất cả thợ"
                          className="h-4 w-4 accent-primary cursor-pointer"
                        />
                      </TableHead>
                    )}
                    <TableHead>Đối tác thợ</TableHead>
                    <TableHead>Số điện thoại</TableHead>
                    <TableHead>Trực tuyến</TableHead>
                    <TableHead>e-KYC</TableHead>
                    <TableHead>Đánh giá / Điểm</TableHead>
                    <TableHead>Đã hoàn thành</TableHead>
                    <TableHead>Ngày tạo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {helpers.map(h => {
                    const ratingVal = h.average_rating ?? h.rating ?? 0;
                    const completedVal = h.total_completed ?? h.completed_jobs ?? 0;
                    const uid = h.user_id?._id;
                    const canSelect = Boolean(
                      uid && !h.user_id?.is_deleted && h.user_id?.status !== 'suspended',
                    );
                    return (
                      <TableRow key={h._id}>
                        {!readOnlyAdmin && (
                          <TableCell>
                            {canSelect && uid ? (
                              <input
                                type="checkbox"
                                checked={selectedUserIds.includes(uid)}
                                onChange={() => toggleSelect(uid)}
                                aria-label={`Chọn ${h.user_id?.full_name ?? uid}`}
                                className="h-4 w-4 accent-primary cursor-pointer"
                              />
                            ) : null}
                          </TableCell>
                        )}
                        <TableCell>
                          {h.user_id ? (
                            <div className="flex items-center gap-2">
                              <Link
                                href={`/users/${h.user_id._id}`}
                                className="font-medium hover:underline"
                              >
                                {h.user_id.full_name}
                              </Link>
                              {h.user_id.status === 'suspended' && (
                                <Badge variant="danger">Đình chỉ</Badge>
                              )}
                            </div>
                          ) : (
                            <p className="font-medium">—</p>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-sm">
                          {h.user_id?.phone ?? '—'}
                        </TableCell>
                        <TableCell>
                          <Badge variant={HELPER_STATUS_BADGE[h.status] ?? 'secondary'}>
                            {HELPER_STATUS_VI[h.status] ?? h.status}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={KYC_BADGE[h.verification_status] ?? 'secondary'}>
                            {KYC_VI[h.verification_status] ?? h.verification_status}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2 text-sm">
                            {ratingVal > 0 ? (
                              <span className="text-yellow-600 font-medium">
                                ★ {ratingVal.toFixed(1)}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                            {typeof h.performance_score === 'number' && (
                              <span className="text-xs text-muted-foreground">
                                ({h.performance_score.toFixed(1)}đ)
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>{completedVal} việc</TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {formatDateTime(h.created_at)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <Pagination
              page={page}
              totalPages={data.total_pages ?? 1}
              total={data.total}
              limit={limit}
              onLimitChange={nextLimit => {
                setLimit(nextLimit);
                setPage(1);
                setSelectedUserIds([]);
              }}
              onPageChange={p => {
                setPage(p);
                setSelectedUserIds([]);
              }}
            />
          </>
        )}
      </div>

      {bulkSuspendOpen && (
        <PromptDialog
          title={`Đình chỉ ${selectedUserIds.length} tài khoản thợ đã chọn`}
          message={`Bạn sắp đình chỉ ${selectedUserIds.length} tài khoản thợ đang chọn. Thao tác này sẽ được ghi vào Nhật ký hệ thống.`}
          label="Lý do đình chỉ"
          placeholder="Nhập lý do đình chỉ..."
          confirmLabel={`Xác nhận đình chỉ (${selectedUserIds.length})`}
          loading={bulkSuspend.isPending}
          error={bulkSuspendError}
          onSubmit={reason => {
            setBulkSuspendError(null);
            bulkSuspend.mutate(
              {
                user_ids: selectedUserIds,
                reason: reason || 'Đình chỉ hàng loạt đối tác thợ',
              },
              {
                onSuccess: res => {
                  setBulkSuspendOpen(false);
                  setSelectedUserIds([]);
                  setFeedbackMsg(
                    `Đã đình chỉ ${res.suspended_count} tài khoản thợ (bỏ qua ${res.skipped_count} tài khoản).`,
                  );
                },
                onError: (err: any) => {
                  setBulkSuspendError(
                    err?.response?.data?.message || err?.message || 'Không thể đình chỉ hàng loạt',
                  );
                },
              },
            );
          }}
          onClose={() => {
            setBulkSuspendOpen(false);
            setBulkSuspendError(null);
          }}
        />
      )}
    </div>
  );
}
