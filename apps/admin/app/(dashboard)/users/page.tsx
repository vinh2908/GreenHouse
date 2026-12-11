'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Download } from 'lucide-react';
import {
  useAdminUsers,
  useSuspendUser,
  useActivateUser,
  useBulkSuspendUsers,
} from '@/hooks/use-admin';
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
import { downloadCsvFromApi, formatDateTime } from '@/lib/utils';
import { PromptDialog } from '@/components/common/prompt-dialog';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

const STATUS_OPTIONS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'active', label: 'Đang hoạt động' },
  { value: 'inactive', label: 'Chưa kích hoạt' },
  { value: 'suspended', label: 'Bị đình chỉ' },
  { value: 'deleted', label: 'Đã xóa' },
];

const ROLE_OPTIONS = [
  { value: '', label: 'Tất cả vai trò' },
  { value: 'customer', label: 'Khách hàng' },
  { value: 'helper', label: 'Thợ' },
  { value: 'admin', label: 'Quản trị' },
];

const STATUS_BADGE: Record<string, 'success' | 'danger' | 'warning' | 'secondary'> = {
  active: 'success',
  inactive: 'secondary',
  suspended: 'danger',
  pending_verification: 'warning',
  deleted: 'danger',
};

const STATUS_VI: Record<string, string> = {
  active: 'Hoạt động',
  inactive: 'Chưa kích hoạt',
  suspended: 'Đình chỉ',
  pending_verification: 'Chờ xác minh',
  deleted: 'Đã xóa',
};

const ROLE_VI: Record<string, string> = {
  customer: 'Khách hàng',
  helper: 'Thợ',
  admin: 'Quản trị',
};

interface AdminUserRow {
  _id: string;
  full_name: string;
  email?: string;
  phone: string;
  roles: string[];
  status: string;
  is_deleted?: boolean;
  admin_access_level?: 'full' | 'read_only';
  created_at: string;
}

export default function UsersPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const [suspendTarget, setSuspendTarget] = useState<{ _id: string; full_name?: string } | null>(
    null,
  );
  const [suspendError, setSuspendError] = useState<string | null>(null);
  const [activateTarget, setActivateTarget] = useState<{ _id: string; full_name?: string } | null>(
    null,
  );
  const [activateError, setActivateError] = useState<string | null>(null);
  const [bulkSuspendOpen, setBulkSuspendOpen] = useState(false);
  const [bulkSuspendError, setBulkSuspendError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [role, setRole] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeValue>({ preset: 'all' });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [searchInput, setSearchInput] = useState('');
  const [exporting, setExporting] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useAdminUsers({
    search: search || undefined,
    status: status || undefined,
    role: role || undefined,
    from: dateRange.from,
    to: dateRange.to,
    page,
    limit,
  });

  const suspend = useSuspendUser();
  const activate = useActivateUser();
  const bulkSuspend = useBulkSuspendUsers();

  const users: AdminUserRow[] = data?.users ?? [];
  const selectableUsers = users.filter(
    u => !u.roles?.includes('admin') && !u.is_deleted && u.status !== 'suspended',
  );
  const allVisibleSelected =
    selectableUsers.length > 0 && selectableUsers.every(u => selectedIds.includes(u._id));

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearch(searchInput.trim());
    setPage(1);
    setSelectedIds([]);
  };

  const handleExportCsv = async () => {
    setExporting(true);
    setFeedbackMsg(null);
    try {
      const res = await downloadCsvFromApi(
        '/admin/export/csv/users',
        {
          search: search || undefined,
          status: status || undefined,
          role: role || undefined,
          from: dateRange.from,
          to: dateRange.to,
        },
        'nguoi-dung.csv',
      );
      setFeedbackMsg(
        res.truncated
          ? `Cảnh báo: Kết quả có ${res.total.toLocaleString('vi-VN')} dòng, hệ thống xuất tối đa ${res.limit.toLocaleString('vi-VN')} dòng đầu tiên (${res.filename}). Hãy thu hẹp bộ lọc để xuất đầy đủ.`
          : `Đã xuất ${res.count.toLocaleString('vi-VN')} bản ghi ra ${res.filename}.`,
      );
    } catch (err: any) {
      setFeedbackMsg(err?.response?.data?.message || 'Không thể xuất CSV người dùng.');
    } finally {
      setExporting(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(prev => prev.filter(id => !selectableUsers.some(u => u._id === id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...selectableUsers.map(u => u._id)])));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Quản lý người dùng</h1>
          <p className="text-muted-foreground">
            {isLoading ? (
              'Đang tải số liệu...'
            ) : (
              <>
                Tổng cộng{' '}
                <span className="font-semibold text-foreground">
                  {(data?.total ?? 0).toLocaleString('vi-VN')}
                </span>{' '}
                người dùng
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {selectedIds.length > 0 && !readOnlyAdmin && (
            <Button
              variant="destructive"
              onClick={() => {
                setBulkSuspendError(null);
                setBulkSuspendOpen(true);
              }}
            >
              Đình chỉ hàng loạt ({selectedIds.length})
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
        </div>
      </div>

      {feedbackMsg && (
        <div className="rounded-lg border bg-card px-4 py-2.5 text-sm">{feedbackMsg}</div>
      )}

      {/* Filters */}
      <div className="space-y-3">
        <form onSubmit={handleSearch} className="flex gap-3 flex-wrap">
          <div className="flex-1 min-w-[220px]">
            <Input
              placeholder="Tìm kiếm tên, SĐT, email..."
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
            />
          </div>
          <Select
            options={ROLE_OPTIONS}
            value={role}
            onChange={e => {
              setRole(e.target.value);
              setPage(1);
              setSelectedIds([]);
            }}
            className="w-44"
          />
          <Select
            options={STATUS_OPTIONS}
            value={status}
            onChange={e => {
              setStatus(e.target.value);
              setPage(1);
              setSelectedIds([]);
            }}
            className="w-48"
          />
          <Button type="submit" variant="outline">
            Tìm kiếm
          </Button>
          {(search || status || role || dateRange.preset !== 'all') && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSearch('');
                setSearchInput('');
                setStatus('');
                setRole('');
                setDateRange({ preset: 'all' });
                setPage(1);
                setSelectedIds([]);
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
            setSelectedIds([]);
          }}
        />
      </div>

      {/* Table */}
      <div className="rounded-lg border bg-card overflow-hidden max-w-full">
        {isLoading ? (
          <Loading />
        ) : isError ? (
          <ErrorRetry
            message="Không thể tải danh sách người dùng. Vui lòng thử lại."
            onRetry={() => refetch()}
          />
        ) : !users.length ? (
          <EmptyState message="Không tìm thấy người dùng nào" />
        ) : (
          <>
            <div className="overflow-x-auto w-full">
              <Table className="min-w-[780px]">
                <TableHeader>
                  <TableRow>
                    {!readOnlyAdmin && (
                      <TableHead className="w-10">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAll}
                          aria-label="Chọn tất cả người dùng có thể đình chỉ"
                          className="h-4 w-4 accent-primary cursor-pointer"
                        />
                      </TableHead>
                    )}
                    <TableHead>Người dùng</TableHead>
                    <TableHead>Số điện thoại</TableHead>
                    <TableHead>Vai trò</TableHead>
                    <TableHead>Trạng thái</TableHead>
                    <TableHead>Ngày tạo</TableHead>
                    <TableHead className="text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map(user => {
                    const isAdmin = user.roles?.includes('admin');
                    const canBulkSelect =
                      !isAdmin && !user.is_deleted && user.status !== 'suspended';
                    return (
                      <TableRow key={user._id}>
                        {!readOnlyAdmin && (
                          <TableCell>
                            {canBulkSelect ? (
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(user._id)}
                                onChange={() => toggleSelect(user._id)}
                                aria-label={`Chọn ${user.full_name}`}
                                className="h-4 w-4 accent-primary cursor-pointer"
                              />
                            ) : null}
                          </TableCell>
                        )}
                        <TableCell>
                          <div>
                            <Link
                              href={`/users/${user._id}`}
                              className="font-medium hover:underline"
                            >
                              {user.full_name || 'Chưa đặt tên'}
                            </Link>
                            {user.email && (
                              <p className="text-xs text-muted-foreground">{user.email}</p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-sm">{user.phone}</TableCell>
                        <TableCell>
                          <div className="flex gap-1 flex-wrap">
                            {user.roles.map(r => (
                              <Badge key={r} variant="outline">
                                {ROLE_VI[r] ?? r}
                              </Badge>
                            ))}
                            {isAdmin && user.admin_access_level === 'read_only' && (
                              <Badge variant="warning">Chỉ xem</Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              user.is_deleted
                                ? 'danger'
                                : (STATUS_BADGE[user.status] ?? 'secondary')
                            }
                          >
                            {user.is_deleted ? 'Đã xóa' : (STATUS_VI[user.status] ?? user.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {formatDateTime(user.created_at)}
                        </TableCell>
                        <TableCell className="text-right">
                          {readOnlyAdmin ? (
                            <Link
                              href={`/users/${user._id}`}
                              className="text-xs text-primary hover:underline font-medium"
                            >
                              Chi tiết
                            </Link>
                          ) : isAdmin ? (
                            <Link
                              href={`/users/${user._id}`}
                              className="text-xs text-muted-foreground hover:underline"
                            >
                              Quản trị viên
                            </Link>
                          ) : user.is_deleted ? (
                            <Link
                              href={`/users/${user._id}`}
                              className="text-xs text-primary hover:underline font-medium"
                            >
                              Xem & khôi phục
                            </Link>
                          ) : user.status === 'suspended' ? (
                            <Button
                              size="sm"
                              variant="outline"
                              loading={activate.isPending && activateTarget?._id === user._id}
                              onClick={() => {
                                setActivateError(null);
                                setActivateTarget(user);
                              }}
                            >
                              Kích hoạt
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="destructive"
                              loading={suspend.isPending && suspendTarget?._id === user._id}
                              onClick={() => {
                                setSuspendError(null);
                                setSuspendTarget(user);
                              }}
                            >
                              Đình chỉ
                            </Button>
                          )}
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
                setSelectedIds([]);
              }}
              onPageChange={p => {
                setPage(p);
                setSelectedIds([]);
              }}
            />
          </>
        )}
      </div>

      {suspendTarget && (
        <PromptDialog
          title="Đình chỉ tài khoản"
          label={'Lý do đình chỉ tài khoản "' + (suspendTarget.full_name ?? '') + '"'}
          placeholder="Nhập lý do đình chỉ..."
          confirmLabel="Đình chỉ"
          loading={suspend.isPending}
          error={suspendError}
          onSubmit={reason => {
            setSuspendError(null);
            suspend.mutate(
              {
                id: suspendTarget._id,
                reason: reason || 'Vi phạm quy định nền tảng',
              },
              {
                onSuccess: () => {
                  setSuspendTarget(null);
                  setSuspendError(null);
                },
                onError: (err: any) => {
                  setSuspendError(
                    err?.response?.data?.message || err?.message || 'Không thể đình chỉ tài khoản',
                  );
                },
              },
            );
          }}
          onClose={() => {
            setSuspendTarget(null);
            setSuspendError(null);
          }}
        />
      )}

      {activateTarget && (
        <PromptDialog
          title="Mở khóa tài khoản"
          message={`Bạn có chắc chắn muốn mở khóa (kích hoạt lại) cho tài khoản "${activateTarget.full_name || 'người dùng'}"?`}
          confirmLabel="Mở khóa"
          requireInput={false}
          loading={activate.isPending}
          error={activateError}
          onSubmit={() => {
            setActivateError(null);
            activate.mutate(activateTarget._id, {
              onSuccess: () => {
                setActivateTarget(null);
                setActivateError(null);
              },
              onError: (err: any) => {
                setActivateError(
                  err?.response?.data?.message || err?.message || 'Không thể mở khóa tài khoản',
                );
              },
            });
          }}
          onClose={() => {
            setActivateTarget(null);
            setActivateError(null);
          }}
        />
      )}

      {bulkSuspendOpen && (
        <PromptDialog
          title={`Đình chỉ ${selectedIds.length} tài khoản đã chọn`}
          message={`Bạn sắp đình chỉ ${selectedIds.length} tài khoản người dùng đang chọn. Thao tác này sẽ được ghi vào Nhật ký hệ thống.`}
          label="Lý do đình chỉ hàng loạt"
          placeholder="Nhập lý do đình chỉ..."
          confirmLabel={`Xác nhận đình chỉ (${selectedIds.length})`}
          loading={bulkSuspend.isPending}
          error={bulkSuspendError}
          onSubmit={reason => {
            setBulkSuspendError(null);
            bulkSuspend.mutate(
              {
                user_ids: selectedIds,
                reason: reason || 'Đình chỉ hàng loạt theo kiểm tra vận hành',
              },
              {
                onSuccess: res => {
                  setBulkSuspendOpen(false);
                  setSelectedIds([]);
                  setFeedbackMsg(
                    `Đã đình chỉ ${res.suspended_count} tài khoản (bỏ qua ${res.skipped_count} tài khoản không hợp lệ/đã đình chỉ).`,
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
