'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  useActivateUser,
  useAdminUser,
  useApproveKyc,
  useRejectKyc,
  useSuspendUser,
  useDeleteUser,
  useRestoreUser,
  useUpdateAdminLevel,
} from '@/hooks/use-admin';
import { useAuthStore, useIsReadOnlyAdmin } from '@/stores/auth.store';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Loading,
  StatCard,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';
import { PhotoGrid } from '@/components/common/photo-grid';
import { PromptDialog } from '@/components/common/prompt-dialog';
import { formatDate, formatDateTime, formatVND } from '@/lib/utils';
import { STATUS_BADGE, STATUS_VI } from '../../jobs/status';

type Ref = {
  _id: string;
  full_name?: string;
  phone?: string;
  name?: string;
  title?: string;
} | null;

interface JobRow {
  _id: string;
  title: string;
  status: string;
  created_at: string;
  is_sos?: boolean;
  address?: { district?: string; city?: string };
  service_id?: Ref;
  customer_id?: Ref;
  helper_id?: Ref;
}

interface Txn {
  _id: string;
  type: string;
  status: string;
  amount: number;
  description: string;
  created_at: string;
}

interface ReviewRow {
  _id: string;
  rating: number;
  comment?: string;
  created_at: string;
  job_id?: Ref;
  customer_id?: Ref;
  helper_id?: Ref;
}

const KYC_VI: Record<
  string,
  { label: string; variant: 'success' | 'warning' | 'danger' | 'secondary' }
> = {
  approved: { label: 'Đã duyệt', variant: 'success' },
  pending: { label: 'Chờ duyệt', variant: 'warning' },
  rejected: { label: 'Từ chối', variant: 'danger' },
  unsubmitted: { label: 'Chưa nộp', variant: 'secondary' },
  not_submitted: { label: 'Chưa nộp', variant: 'secondary' },
};

const ROLE_VI: Record<string, string> = {
  customer: 'Khách hàng',
  helper: 'Thợ',
  admin: 'Quản trị',
};
const TXN_VI: Record<string, string> = {
  payment: 'Thanh toán',
  earning: 'Thu nhập',
  withdrawal: 'Rút tiền',
  refund: 'Hoàn tiền',
  topup: 'Nạp tiền',
  commission: 'Phí dịch vụ',
  adjustment: 'Điều chỉnh',
};

const TXN_STATUS_VI: Record<string, string> = {
  pending: 'Chờ xử lý',
  completed: 'Thành công',
  success: 'Thành công',
  failed: 'Thất bại',
  cancelled: 'Đã hủy',
  rejected: 'Từ chối',
};

const WITHDRAWAL_STATUS_VI: Record<
  string,
  { label: string; variant: 'warning' | 'info' | 'success' | 'danger' | 'secondary' }
> = {
  pending: { label: 'Chờ duyệt', variant: 'warning' },
  processing: { label: 'Đang xử lý', variant: 'info' },
  completed: { label: 'Thành công', variant: 'success' },
  rejected: { label: 'Từ chối', variant: 'danger' },
};

const HELPER_STATUS_VI: Record<string, string> = {
  online: 'Đang trực tuyến',
  busy: 'Đang bận',
  offline: 'Ngoại tuyến',
};

const sum = (counts?: Record<string, number>) =>
  Object.values(counts ?? {}).reduce((a, b) => a + b, 0);

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="text-sm">{children ?? '—'}</div>
    </div>
  );
}

function JobsTable({
  jobs,
  counterpart,
  totalCount,
}: {
  jobs: JobRow[];
  counterpart: 'customer_id' | 'helper_id';
  totalCount?: number;
}) {
  if (!jobs.length) return <EmptyState message="Chưa có công việc" />;
  return (
    <div className="space-y-2">
      {totalCount != null && totalCount > jobs.length ? (
        <p className="text-xs text-muted-foreground italic">
          Hiển thị {jobs.length} công việc mới nhất trong tổng số {totalCount} đơn
        </p>
      ) : totalCount != null ? (
        <p className="text-xs text-muted-foreground italic">Tổng số: {totalCount} đơn</p>
      ) : null}
      <div className="overflow-x-auto w-full">
        <Table className="min-w-[600px]">
          <TableHeader>
            <TableRow>
              <TableHead>Công việc</TableHead>
              <TableHead>{counterpart === 'helper_id' ? 'Thợ' : 'Khách hàng'}</TableHead>
              <TableHead>Trạng thái</TableHead>
              <TableHead>Ngày tạo</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.map(j => (
              <TableRow key={j._id}>
                <TableCell>
                  <Link href={`/jobs/${j._id}`} className="font-medium hover:underline">
                    {j.title}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {j.service_id?.name} · {j.address?.district}, {j.address?.city}
                  </p>
                </TableCell>
                <TableCell className="text-sm">
                  {j[counterpart] ? (
                    <Link href={`/users/${j[counterpart]!._id}`} className="hover:underline">
                      {j[counterpart]!.full_name}
                    </Link>
                  ) : (
                    '—'
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant={STATUS_BADGE[j.status] ?? 'secondary'}>
                    {STATUS_VI[j.status] ?? j.status}
                  </Badge>
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {formatDateTime(j.created_at)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function ReviewList({ reviews, by }: { reviews: ReviewRow[]; by: 'customer_id' | 'helper_id' }) {
  if (!reviews.length) return <EmptyState message="Chưa có đánh giá" />;
  return (
    <ul className="divide-y">
      {reviews.map(r => (
        <li key={r._id} className="py-3 text-sm">
          <p>
            <b>{'★'.repeat(r.rating)}</b>
            <span className="text-muted-foreground">{'★'.repeat(5 - r.rating)}</span> ·{' '}
            {by === 'customer_id' ? 'từ' : 'cho'} {r[by]?.full_name ?? '—'} · {r.job_id?.title}
          </p>
          {r.comment && <p className="mt-1">{r.comment}</p>}
          <p className="text-xs text-muted-foreground">{formatDateTime(r.created_at)}</p>
        </li>
      ))}
    </ul>
  );
}

const TABS = [
  { key: 'overview', label: 'Tổng quan' },
  { key: 'customer', label: 'Đơn đã đặt' },
  { key: 'helper', label: 'Việc đã nhận' },
  { key: 'wallet', label: 'Ví & giao dịch' },
  { key: 'reviews', label: 'Đánh giá' },
] as const;

export default function UserDetailPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const currentAdminId = useAuthStore(s => s.user?._id);
  const [levelError, setLevelError] = useState<string | null>(null);
  // B106: dialog nhập lý do thay cho prompt() của trình duyệt
  const [suspendDialogOpen, setSuspendDialogOpen] = useState(false);
  const [suspendError, setSuspendError] = useState<string | null>(null);
  const [activateDialogOpen, setActivateDialogOpen] = useState(false);
  const [activateError, setActivateError] = useState<string | null>(null);
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [rejectKycDialogOpen, setRejectKycDialogOpen] = useState(false);
  const [approveKycDialogOpen, setApproveKycDialogOpen] = useState(false);
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useAdminUser(id);
  const suspend = useSuspendUser();
  const deleteUser = useDeleteUser();
  const restoreUser = useRestoreUser();
  const activate = useActivateUser();
  const approveKyc = useApproveKyc();
  const rejectKyc = useRejectKyc();
  const updateAdminLevel = useUpdateAdminLevel();
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('overview');

  if (isLoading) return <Loading />;
  if (error || !data?.user) return <EmptyState message="Không tìm thấy người dùng" />;

  const { user, helper_profile: hp, customer_profile: cp, wallet, job_counts, rating_stats } = data;
  const isHelper = !!hp || user.roles?.includes('helper');
  const kyc = KYC_VI[hp?.verification_status ?? 'unsubmitted'] ?? KYC_VI.unsubmitted;
  const suspended = user.status === 'suspended';
  const isAdmin = user.roles?.includes('admin');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          {user.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={user.avatar} alt="" className="h-16 w-16 rounded-full border object-cover" />
          ) : (
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted text-xl font-semibold">
              {user.full_name?.[0] ?? '?'}
            </div>
          )}
          <div className="min-w-0">
            <Link href="/users" className="text-sm text-muted-foreground hover:underline">
              ← Quay lại danh sách người dùng
            </Link>
            <h1 className="break-words text-2xl font-bold tracking-tight">{user.full_name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className="font-mono">{user.phone}</span>
              {user.roles?.map((r: string) => (
                <Badge key={r} variant="secondary">
                  {ROLE_VI[r] ?? r}
                </Badge>
              ))}
              <Badge variant={suspended ? 'danger' : 'success'}>
                {suspended ? 'Đã khóa' : 'Hoạt động'}
              </Badge>
              {isAdmin && (
                <Badge variant={user.admin_access_level === 'read_only' ? 'warning' : 'default'}>
                  {user.admin_access_level === 'read_only' ? 'Admin Chỉ xem' : 'Admin Toàn quyền'}
                </Badge>
              )}
              {isHelper && <Badge variant={kyc.variant}>KYC: {kyc.label}</Badge>}
            </div>
          </div>
        </div>
        {isAdmin && !readOnlyAdmin && currentAdminId && user._id !== currentAdminId && (
          <div className="flex flex-col items-end gap-1">
            <Button
              variant="outline"
              disabled={updateAdminLevel.isPending}
              onClick={() => {
                setLevelError(null);
                const nextLevel = user.admin_access_level === 'read_only' ? 'full' : 'read_only';
                updateAdminLevel.mutate(
                  { id: user._id, level: nextLevel },
                  {
                    onError: (err: any) => {
                      setLevelError(err?.response?.data?.message || 'Không thể đổi quyền quản trị');
                    },
                  },
                );
              }}
            >
              {user.admin_access_level === 'read_only'
                ? 'Cấp quyền Toàn quyền'
                : 'Chuyển sang Chỉ xem (Read-only)'}
            </Button>
            {levelError && <p className="text-xs text-destructive">{levelError}</p>}
          </div>
        )}
        {!isAdmin && !readOnlyAdmin && (
          <>
            <Button
              variant={suspended ? 'default' : 'destructive'}
              disabled={suspend.isPending || activate.isPending}
              onClick={() => {
                if (suspended) {
                  setActivateError(null);
                  setActivateDialogOpen(true);
                } else {
                  setSuspendError(null);
                  setSuspendDialogOpen(true);
                }
              }}
            >
              {suspended ? 'Mở khóa tài khoản' : 'Khóa tài khoản'}
            </Button>
            {user.is_deleted ? (
              <Button
                variant="default"
                disabled={restoreUser.isPending}
                onClick={() => {
                  setRestoreError(null);
                  setRestoreDialogOpen(true);
                }}
              >
                Khôi phục tài khoản
              </Button>
            ) : (
              <Button
                variant="destructive"
                disabled={deleteUser.isPending}
                onClick={() => {
                  setDeleteError(null);
                  setDeleteDialogOpen(true);
                }}
              >
                Xóa tài khoản
              </Button>
            )}
          </>
        )}
      </div>

      {suspended && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          Tài khoản bị khóa{user.suspended_at ? ` lúc ${formatDateTime(user.suspended_at)}` : ''}.
          {user.suspension_reason && <> Lý do: {user.suspension_reason}</>}
        </div>
      )}

      {activateDialogOpen && (
        <PromptDialog
          title="Mở khóa tài khoản"
          message={`Bạn có chắc chắn muốn mở khóa tài khoản "${user.full_name ?? user.phone ?? ''}"?`}
          confirmLabel="Mở khóa tài khoản"
          requireInput={false}
          loading={activate.isPending}
          error={activateError}
          onSubmit={() => {
            setActivateError(null);
            activate.mutate(user._id, {
              onSuccess: () => {
                setActivateDialogOpen(false);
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
            setActivateDialogOpen(false);
            setActivateError(null);
          }}
        />
      )}
      {restoreDialogOpen && (
        <PromptDialog
          title="Khôi phục tài khoản"
          message={`Bạn có chắc chắn muốn khôi phục tài khoản đã xóa "${user.full_name ?? user.phone ?? ''}"?`}
          confirmLabel="Khôi phục tài khoản"
          requireInput={false}
          loading={restoreUser.isPending}
          error={restoreError}
          onSubmit={() => {
            setRestoreError(null);
            restoreUser.mutate(user._id, {
              onSuccess: () => {
                setRestoreDialogOpen(false);
                setRestoreError(null);
              },
              onError: (err: any) => {
                setRestoreError(
                  err?.response?.data?.message || err?.message || 'Không thể khôi phục tài khoản',
                );
              },
            });
          }}
          onClose={() => {
            setRestoreDialogOpen(false);
            setRestoreError(null);
          }}
        />
      )}
      {deleteDialogOpen && (
        <PromptDialog
          title="Xóa tài khoản"
          message={
            'Bạn có chắc chắn muốn xóa (mềm) tài khoản "' +
            (user.full_name ?? user.phone ?? user.email ?? '') +
            '"? Tài khoản sẽ không đăng nhập được nữa, dữ liệu không bị xóa cứng và có thể khôi phục lại.'
          }
          confirmLabel="Xóa tài khoản"
          requireInput={false}
          loading={deleteUser.isPending}
          error={deleteError}
          onSubmit={() => {
            setDeleteError(null);
            deleteUser.mutate(user._id, {
              onSuccess: () => {
                setDeleteDialogOpen(false);
                setDeleteError(null);
              },
              onError: (err: any) => {
                setDeleteError(
                  err?.response?.data?.message || err?.message || 'Không thể xóa tài khoản',
                );
              },
            });
          }}
          onClose={() => {
            setDeleteDialogOpen(false);
            setDeleteError(null);
          }}
        />
      )}
      {suspendDialogOpen && (
        <PromptDialog
          title="Khóa tài khoản"
          label="Lý do khóa tài khoản"
          placeholder="Nhập lý do khóa tài khoản..."
          confirmLabel="Khóa tài khoản"
          loading={suspend.isPending}
          error={suspendError}
          onSubmit={reason => {
            setSuspendError(null);
            suspend.mutate(
              { id: user._id, reason },
              {
                onSuccess: () => {
                  setSuspendDialogOpen(false);
                  setSuspendError(null);
                },
                onError: (err: any) => {
                  setSuspendError(
                    err?.response?.data?.message || err?.message || 'Không thể khóa tài khoản',
                  );
                },
              },
            );
          }}
          onClose={() => {
            setSuspendDialogOpen(false);
            setSuspendError(null);
          }}
        />
      )}
      {rejectKycDialogOpen && (
        <PromptDialog
          title="Từ chối e-KYC"
          label="Lý do từ chối"
          placeholder="Nhập lý do từ chối hồ sơ..."
          confirmLabel="Từ chối"
          onSubmit={reason => {
            setRejectKycDialogOpen(false);
            rejectKyc.mutate({ userId: user._id, reason });
          }}
          onClose={() => setRejectKycDialogOpen(false)}
        />
      )}
      {approveKycDialogOpen && (
        <PromptDialog
          title="Duyệt e-KYC"
          confirmLabel="Duyệt"
          requireInput={false}
          onSubmit={() => {
            setApproveKycDialogOpen(false);
            approveKyc.mutate(user._id);
          }}
          onClose={() => setApproveKycDialogOpen(false)}
        />
      )}

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Đơn đã đặt" value={sum(job_counts?.as_customer)} />
        <StatCard title="Việc đã nhận" value={sum(job_counts?.as_helper)} />
        <StatCard title="Số dư ví" value={wallet ? formatVND(wallet.balance) : 'Chưa có ví'} />
        <StatCard
          title="Đánh giá (thợ)"
          value={rating_stats?.total ? `${rating_stats.average}★` : '—'}
          description={`${rating_stats?.total ?? 0} lượt · ${job_counts?.as_helper?.completed ?? 0} việc xong`}
        />
      </div>

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b">
        {TABS.filter(t => t.key !== 'helper' || isHelper).map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${
              tab === t.key
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Tài khoản</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <Field label="Email">{user.email}</Field>
              <Field label="Xác minh SĐT">{user.is_verified ? 'Đã xác minh' : 'Chưa'}</Field>
              <Field label="Vai trò đang dùng">
                {ROLE_VI[user.active_role] ?? user.active_role}
              </Field>
              <Field label="Ngày tạo">{formatDate(user.created_at)}</Field>
              {cp && (
                <>
                  <Field label="Tổng chi tiêu">{formatVND(cp.total_spent ?? 0)}</Field>
                  <Field label="Địa chỉ đã lưu">{cp.addresses?.length ?? 0}</Field>
                </>
              )}
            </CardContent>
          </Card>

          {isHelper && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Hồ sơ thợ</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Trạng thái">
                    {hp?.status ? (HELPER_STATUS_VI[hp.status] ?? hp.status) : '—'}
                  </Field>
                  <Field label="Kinh nghiệm">
                    {hp?.years_experience != null ? `${hp.years_experience} năm` : null}
                  </Field>
                  <Field label="Dịch vụ đã đăng ký">
                    {hp?.service_ids?.length
                      ? hp.service_ids.map((s: { name: string }) => s.name).join(', ')
                      : 'Chưa đăng ký dịch vụ nào (nhận tất cả dịch vụ)'}
                  </Field>
                  <Field label="Khu vực">{hp?.working_areas?.join(', ') || null}</Field>
                </div>

                {/* Lịch làm việc chi tiết (Lệnh 6) */}
                <div className="rounded-lg border bg-muted/20 p-4 space-y-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Cấu hình lịch làm việc (Availability)
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2 text-sm">
                    <div>
                      <span className="text-xs text-muted-foreground">Công tắc lịch: </span>
                      <Badge variant={hp?.availability?.enabled ? 'success' : 'secondary'}>
                        {hp?.availability?.enabled ? 'Đang BẬT' : 'Đang TẮT (Nhận mọi đơn)'}
                      </Badge>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Khung giờ làm: </span>
                      <span className="font-semibold">
                        {hp?.availability?.start_time || '07:00'} –{' '}
                        {hp?.availability?.end_time || '19:00'}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Ngày làm trong tuần: </span>
                      <span className="font-medium">
                        {hp?.availability?.days_of_week?.length === 7
                          ? 'Tất cả 7 ngày trong tuần'
                          : hp?.availability?.days_of_week?.length
                            ? hp.availability.days_of_week
                                .map((d: number) => ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d])
                                .join(', ')
                            : 'Chưa chọn ngày'}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-muted-foreground">Ngày nghỉ chặn: </span>
                      <span className="font-medium">
                        {hp?.availability?.blocked_dates?.length
                          ? hp.availability.blocked_dates.join(', ')
                          : 'Không có'}
                      </span>
                    </div>
                  </div>
                </div>

                {hp?.bio && <Field label="Giới thiệu">{hp.bio}</Field>}
                <Field label="Tài khoản ngân hàng">
                  {hp?.bank_account ? (
                    <>
                      {hp.bank_account.bank_name} ·{' '}
                      <span className="font-mono">{hp.bank_account.account_number}</span> ·{' '}
                      {hp.bank_account.account_name}
                    </>
                  ) : null}
                </Field>
              </CardContent>
            </Card>
          )}

          {isHelper &&
            hp?.verification_status &&
            hp.verification_status !== 'unsubmitted' &&
            hp.verification_status !== 'not_submitted' && (
              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle className="text-base">Hồ sơ e-KYC</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span>
                      Số CCCD: <b className="font-mono">{hp.id_card_number ?? '—'}</b>
                    </span>
                    <Badge variant={kyc.variant}>{kyc.label}</Badge>
                    {hp.verified_at && (
                      <span className="text-muted-foreground">
                        Duyệt lúc {formatDateTime(hp.verified_at)}
                      </span>
                    )}
                    {hp.rejection_reason && (
                      <span className="text-destructive">Lý do từ chối: {hp.rejection_reason}</span>
                    )}
                  </div>
                  <PhotoGrid
                    urls={[hp.id_card_front, hp.id_card_back, hp.selfie_photo].filter(Boolean)}
                  />
                  {hp.verification_status === 'pending' && !readOnlyAdmin && (
                    <div className="flex gap-2">
                      <Button
                        disabled={approveKyc.isPending}
                        onClick={() => setApproveKycDialogOpen(true)}
                      >
                        Duyệt KYC
                      </Button>
                      <Button
                        variant="outline"
                        disabled={rejectKyc.isPending}
                        onClick={() => setRejectKycDialogOpen(true)}
                      >
                        Từ chối
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
        </div>
      )}

      {tab === 'customer' && (
        <Card>
          <CardContent className="pt-6">
            <JobsTable
              jobs={data.jobs_as_customer}
              counterpart="helper_id"
              totalCount={sum(job_counts?.as_customer)}
            />
          </CardContent>
        </Card>
      )}

      {tab === 'helper' && (
        <Card>
          <CardContent className="pt-6">
            <JobsTable
              jobs={data.jobs_as_helper}
              counterpart="customer_id"
              totalCount={sum(job_counts?.as_helper)}
            />
          </CardContent>
        </Card>
      )}

      {tab === 'wallet' && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard title="Số dư" value={wallet ? formatVND(wallet.balance) : 'Chưa có ví'} />
            <StatCard
              title="Tổng thu nhập"
              value={wallet ? formatVND(wallet.total_earned ?? 0) : '—'}
            />
            <StatCard
              title="Đã rút"
              value={wallet ? formatVND(wallet.total_withdrawn ?? 0) : '—'}
            />
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Giao dịch gần đây</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto w-full">
              {!data.transactions.length ? (
                <EmptyState message="Chưa có giao dịch" />
              ) : (
                <Table className="min-w-[600px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Loại</TableHead>
                      <TableHead>Mô tả</TableHead>
                      <TableHead>Số tiền</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead>Thời gian</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.transactions.map((t: Txn) => (
                      <TableRow key={t._id}>
                        <TableCell className="text-sm">{TXN_VI[t.type] ?? t.type}</TableCell>
                        <TableCell className="text-sm">{t.description}</TableCell>
                        <TableCell className="text-sm font-medium">
                          {t.amount < 0
                            ? formatVND(t.amount)
                            : `${t.type === 'earning' || t.type === 'refund' || t.type === 'topup' ? '+' : '−'}${formatVND(t.amount)}`}
                        </TableCell>
                        <TableCell className="text-sm">
                          {TXN_STATUS_VI[t.status] ?? t.status}
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {formatDateTime(t.created_at)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {/* B01: Lịch sử rút tiền của user */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">Lịch sử rút tiền (10 gần nhất)</CardTitle>
              <Link href="/payments" className="text-xs text-primary hover:underline">
                Xem tất cả tại trang Thanh toán →
              </Link>
            </CardHeader>
            <CardContent className="overflow-x-auto w-full">
              {!data.withdrawals?.length ? (
                <EmptyState message="Chưa có yêu cầu rút tiền" />
              ) : (
                <Table className="min-w-[600px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Mã</TableHead>
                      <TableHead>Số tiền</TableHead>
                      <TableHead>Ngân hàng</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead>Thời gian</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.withdrawals.map((w: any) => {
                      const st = WITHDRAWAL_STATUS_VI[w.status] ?? {
                        label: w.status,
                        variant: 'secondary' as const,
                      };
                      return (
                        <TableRow key={w._id}>
                          <TableCell className="font-mono text-xs">{w._id.slice(-8)}</TableCell>
                          <TableCell className="text-sm font-medium">
                            {formatVND(w.amount)}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {w.bank_info?.bank_name} · {w.bank_info?.account_number}
                          </TableCell>
                          <TableCell>
                            <Badge variant={st.variant}>{st.label}</Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {formatDateTime(w.created_at)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'reviews' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Nhận được (với vai trò thợ)</CardTitle>
            </CardHeader>
            <CardContent>
              <ReviewList reviews={data.reviews_received} by="customer_id" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Đã viết (với vai trò khách)</CardTitle>
            </CardHeader>
            <CardContent>
              <ReviewList reviews={data.reviews_written} by="helper_id" />
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
