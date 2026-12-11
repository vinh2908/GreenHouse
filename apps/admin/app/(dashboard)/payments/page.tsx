'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import { Download } from 'lucide-react';
import { useAdminWithdrawals, useAdminTransactions, useProcessWithdrawal } from '@/hooks/use-admin';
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
import { downloadCsvFromApi, formatDateTime, formatVND } from '@/lib/utils';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

const WITHDRAWAL_STATUS_OPTIONS = [
  { value: '', label: 'Tất cả' },
  { value: 'pending', label: 'Chờ xử lý' },
  { value: 'processing', label: 'Đang xử lý' },
  { value: 'completed', label: 'Hoàn thành' },
  { value: 'rejected', label: 'Từ chối' },
];

const WITHDRAWAL_STATUS_VI: Record<string, string> = {
  pending: 'Chờ xử lý',
  processing: 'Đang xử lý',
  completed: 'Hoàn thành',
  rejected: 'Từ chối',
};

const TX_TYPE_OPTIONS = [
  { value: '', label: 'Tất cả loại' },
  { value: 'payment', label: 'Thanh toán' },
  { value: 'earning', label: 'Thu nhập' },
  { value: 'withdrawal', label: 'Rút tiền' },
  { value: 'refund', label: 'Hoàn tiền' },
  { value: 'topup', label: 'Nạp tiền' },
  { value: 'commission', label: 'Phí dịch vụ' },
  { value: 'adjustment', label: 'Điều chỉnh' },
];

const TX_TYPE_VI: Record<string, string> = {
  payment: 'Thanh toán',
  earning: 'Thu nhập',
  withdrawal: 'Rút tiền',
  refund: 'Hoàn tiền',
  topup: 'Nạp tiền',
  commission: 'Phí dịch vụ',
  adjustment: 'Điều chỉnh',
};

const TX_STATUS_OPTIONS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'success', label: 'Thành công' },
  { value: 'pending', label: 'Chờ xử lý' },
  { value: 'failed', label: 'Thất bại' },
  { value: 'cancelled', label: 'Đã hủy' },
];

const TX_STATUS_VI: Record<string, string> = {
  pending: 'Chờ xử lý',
  success: 'Thành công',
  completed: 'Thành công',
  failed: 'Thất bại',
  cancelled: 'Đã hủy',
};

const WITHDRAWAL_BADGE: Record<string, 'success' | 'danger' | 'warning' | 'secondary'> = {
  completed: 'success',
  rejected: 'danger',
  pending: 'warning',
  processing: 'secondary',
};

const TX_TYPE_BADGE: Record<string, 'success' | 'danger' | 'info' | 'secondary' | 'warning'> = {
  payment: 'info',
  earning: 'success',
  withdrawal: 'danger',
  refund: 'secondary',
  topup: 'success',
  commission: 'danger',
  adjustment: 'warning',
};

export default function PaymentsPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const [wStatus, setWStatus] = useState('pending');
  const [wSearchInput, setWSearchInput] = useState('');
  const [wSearch, setWSearch] = useState('');
  const [wDateRange, setWDateRange] = useState<DateRangeValue>({ preset: 'all' });
  const [wPage, setWPage] = useState(1);
  const [wLimit, setWLimit] = useState(20);

  const [txType, setTxType] = useState('');
  const [txStatus, setTxStatus] = useState('');
  const [txSearchInput, setTxSearchInput] = useState('');
  const [txSearch, setTxSearch] = useState('');
  const [txDateRange, setTxDateRange] = useState<DateRangeValue>({ preset: 'all' });
  const [txPage, setTxPage] = useState(1);
  const [txLimit, setTxLimit] = useState(20);
  const [txExporting, setTxExporting] = useState(false);
  const [txExportMsg, setTxExportMsg] = useState<string | null>(null);

  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [approvingItem, setApprovingItem] = useState<any | null>(null);
  const [approveError, setApproveError] = useState<string | null>(null);

  const {
    data: withdrawals,
    isLoading: wLoading,
    isError: wError,
    refetch: refetchW,
  } = useAdminWithdrawals({
    status: wStatus || undefined,
    search: wSearch || undefined,
    from: wDateRange.from,
    to: wDateRange.to,
    page: wPage,
    limit: wLimit,
  });
  const {
    data: transactions,
    isLoading: txLoading,
    isError: txError,
    refetch: refetchTx,
  } = useAdminTransactions({
    type: txType || undefined,
    status: txStatus || undefined,
    search: txSearch || undefined,
    from: txDateRange.from,
    to: txDateRange.to,
    page: txPage,
    limit: txLimit,
  });
  const process = useProcessWithdrawal();

  const handleExportTransactions = async () => {
    setTxExporting(true);
    setTxExportMsg(null);
    try {
      const res = await downloadCsvFromApi(
        '/admin/export/csv/transactions',
        {
          type: txType || undefined,
          status: txStatus || undefined,
          search: txSearch || undefined,
          from: txDateRange.from,
          to: txDateRange.to,
        },
        'giao-dich-thanh-toan.csv',
      );
      setTxExportMsg(
        res.truncated
          ? `Cảnh báo: Có ${res.total.toLocaleString('vi-VN')} giao dịch phù hợp, hệ thống xuất tối đa ${res.limit.toLocaleString('vi-VN')} dòng đầu tiên (${res.filename}).`
          : `Đã xuất ${res.count.toLocaleString('vi-VN')} giao dịch ra ${res.filename}.`,
      );
    } catch (err: any) {
      setTxExportMsg(err?.response?.data?.message || 'Không thể xuất CSV giao dịch.');
    } finally {
      setTxExporting(false);
    }
  };

  const handleApprove = (item: any) => {
    setApproveError(null);
    setApprovingItem(item);
  };

  const handleReject = (id: string) => {
    if (!rejectNote.trim()) {
      setRejectError('Vui lòng nhập lý do từ chối');
      return;
    }
    setRejectError(null);
    process.mutate(
      { id, action: 'reject', admin_note: rejectNote.trim() },
      {
        onSuccess: () => {
          setRejectingId(null);
          setRejectNote('');
          setRejectError(null);
        },
        onError: (err: any) => {
          setRejectError(
            err?.response?.data?.message || err?.message || 'Từ chối yêu cầu rút tiền thất bại',
          );
        },
      },
    );
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Thanh toán & Rút tiền</h1>
      </div>

      {/* Withdrawals */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Yêu cầu rút tiền</h2>
          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={e => {
                e.preventDefault();
                setWSearch(wSearchInput.trim());
                setWPage(1);
              }}
              className="flex gap-2"
            >
              <Input
                placeholder="Tìm tên, SĐT, STK, ngân hàng..."
                value={wSearchInput}
                onChange={e => setWSearchInput(e.target.value)}
                className="w-60"
              />
              <Button type="submit" variant="outline" size="sm">
                Tìm
              </Button>
            </form>
            <Select
              options={WITHDRAWAL_STATUS_OPTIONS}
              value={wStatus}
              onChange={e => {
                setWStatus(e.target.value);
                setWPage(1);
              }}
              className="w-44"
            />
          </div>
        </div>

        <DateRangeFilter
          value={wDateRange}
          onChange={next => {
            setWDateRange(next);
            setWPage(1);
          }}
        />

        <div className="rounded-lg border bg-card overflow-hidden max-w-full">
          {wLoading ? (
            <Loading />
          ) : wError ? (
            <ErrorRetry
              message="Không thể tải danh sách yêu cầu rút tiền"
              onRetry={() => refetchW()}
            />
          ) : !withdrawals?.withdrawals?.length ? (
            <EmptyState message="Không có yêu cầu rút tiền" />
          ) : (
            <>
              <div className="overflow-x-auto w-full">
                <Table className="min-w-[700px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Thợ</TableHead>
                      <TableHead>Số tiền</TableHead>
                      <TableHead>Ngân hàng</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead>Ngày yêu cầu</TableHead>
                      <TableHead className="text-right">Thao tác</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {withdrawals.withdrawals.map(
                      (w: {
                        _id: string;
                        user_id:
                          string | { _id: string; full_name?: string; phone?: string } | null;
                        amount: number;
                        status: string;
                        bank_account: {
                          bank_name: string;
                          account_number: string;
                          account_name: string;
                        };
                        admin_note?: string;
                        created_at: string;
                      }) => (
                        <Fragment key={w._id}>
                          <TableRow>
                            <TableCell>
                              {w.user_id && typeof w.user_id === 'object' ? (
                                <div>
                                  <Link
                                    href={`/users/${w.user_id._id}`}
                                    className="font-medium hover:underline"
                                  >
                                    {w.user_id.full_name ?? '—'}
                                  </Link>
                                  <p className="text-xs text-muted-foreground">{w.user_id.phone}</p>
                                </div>
                              ) : (
                                <span className="font-mono text-xs">{w.user_id ?? '—'}</span>
                              )}
                            </TableCell>
                            <TableCell className="font-semibold text-green-700">
                              {formatVND(w.amount)}
                            </TableCell>
                            <TableCell>
                              <div>
                                <p className="text-sm font-medium">{w.bank_account.bank_name}</p>
                                <p className="text-xs text-muted-foreground font-mono">
                                  {w.bank_account.account_number}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {w.bank_account.account_name}
                                </p>
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge variant={WITHDRAWAL_BADGE[w.status] ?? 'secondary'}>
                                {WITHDRAWAL_STATUS_VI[w.status] ?? w.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {formatDateTime(w.created_at)}
                            </TableCell>
                            <TableCell className="text-right">
                              {w.status === 'pending' && !readOnlyAdmin && (
                                <div className="flex gap-2 justify-end">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="text-green-600 border-green-300"
                                    loading={process.isPending && approvingItem?._id === w._id}
                                    onClick={() => handleApprove(w)}
                                  >
                                    Duyệt
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="text-red-600 border-red-300"
                                    onClick={() => {
                                      setRejectError(null);
                                      setRejectingId(rejectingId === w._id ? null : w._id);
                                    }}
                                  >
                                    Từ chối
                                  </Button>
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                          {rejectingId === w._id && (
                            <TableRow key={`${w._id}-reject`}>
                              <TableCell colSpan={6} className="bg-muted/30 py-2 px-4">
                                <div className="space-y-1">
                                  <div className="flex gap-2">
                                    <input
                                      className="flex-1 h-8 rounded border border-input px-2 text-sm"
                                      placeholder="Lý do từ chối (bắt buộc)..."
                                      value={rejectNote}
                                      onChange={e => {
                                        setRejectNote(e.target.value);
                                        if (rejectError) setRejectError(null);
                                      }}
                                    />
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      loading={process.isPending}
                                      disabled={!rejectNote.trim()}
                                      onClick={() => handleReject(w._id)}
                                    >
                                      Xác nhận
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        setRejectingId(null);
                                        setRejectError(null);
                                      }}
                                    >
                                      Hủy
                                    </Button>
                                  </div>
                                  {rejectError && (
                                    <p className="text-xs text-destructive">{rejectError}</p>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      ),
                    )}
                  </TableBody>
                </Table>
              </div>
              <Pagination
                page={wPage}
                totalPages={withdrawals.total_pages ?? 1}
                total={withdrawals.total}
                limit={wLimit}
                onLimitChange={nextLimit => {
                  setWLimit(nextLimit);
                  setWPage(1);
                }}
                onPageChange={setWPage}
              />
            </>
          )}
        </div>
      </div>

      {/* Transactions */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">Lịch sử giao dịch</h2>
          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={e => {
                e.preventDefault();
                setTxSearch(txSearchInput.trim());
                setTxPage(1);
              }}
              className="flex gap-2"
            >
              <Input
                placeholder="Tìm tên, SĐT, mô tả..."
                value={txSearchInput}
                onChange={e => setTxSearchInput(e.target.value)}
                className="w-56"
              />
              <Button type="submit" variant="outline" size="sm">
                Tìm
              </Button>
            </form>
            <Select
              options={TX_TYPE_OPTIONS}
              value={txType}
              onChange={e => {
                setTxType(e.target.value);
                setTxPage(1);
              }}
              className="w-40"
            />
            <Select
              options={TX_STATUS_OPTIONS}
              value={txStatus}
              onChange={e => {
                setTxStatus(e.target.value);
                setTxPage(1);
              }}
              className="w-44"
            />
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportTransactions}
              disabled={txExporting}
              className="gap-1.5"
            >
              <Download className="h-4 w-4" />
              {txExporting ? 'Đang xuất CSV...' : 'Xuất CSV'}
            </Button>
          </div>
        </div>

        <DateRangeFilter
          value={txDateRange}
          onChange={next => {
            setTxDateRange(next);
            setTxPage(1);
          }}
        />

        {txExportMsg && (
          <div className="rounded-lg border bg-card px-4 py-2 text-sm">{txExportMsg}</div>
        )}

        <div className="rounded-lg border bg-card overflow-hidden max-w-full">
          {txLoading ? (
            <Loading />
          ) : txError ? (
            <ErrorRetry message="Không thể tải danh sách giao dịch" onRetry={() => refetchTx()} />
          ) : !transactions?.transactions?.length ? (
            <EmptyState message="Chưa có giao dịch" />
          ) : (
            <>
              <div className="overflow-x-auto w-full">
                <Table className="min-w-[700px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Người dùng</TableHead>
                      <TableHead>Loại</TableHead>
                      <TableHead>Mô tả</TableHead>
                      <TableHead>Số tiền</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead>Thời gian</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {transactions.transactions.map(
                      (tx: {
                        _id: string;
                        user_id?:
                          | string
                          | { _id: string; full_name?: string; phone?: string; email?: string }
                          | null;
                        type: string;
                        description: string;
                        amount: number;
                        status: string;
                        created_at: string;
                      }) => (
                        <TableRow key={tx._id}>
                          <TableCell>
                            {tx.user_id && typeof tx.user_id === 'object' ? (
                              <div>
                                <p className="text-sm font-medium">{tx.user_id.full_name || '—'}</p>
                                <p className="text-xs text-muted-foreground font-mono">
                                  {tx.user_id.phone || tx.user_id.email || ''}
                                </p>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground font-mono">
                                {typeof tx.user_id === 'string' ? tx.user_id.slice(-6) : '—'}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge variant={TX_TYPE_BADGE[tx.type] ?? 'secondary'}>
                              {TX_TYPE_VI[tx.type] ?? tx.type}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm">{tx.description}</TableCell>
                          <TableCell
                            className={`font-semibold ${
                              tx.type === 'earning' || tx.type === 'refund' || tx.type === 'topup'
                                ? 'text-green-700'
                                : 'text-foreground'
                            }`}
                          >
                            {tx.amount < 0
                              ? formatVND(tx.amount)
                              : `${tx.type === 'earning' || tx.type === 'refund' || tx.type === 'topup' ? '+' : '−'}${formatVND(tx.amount)}`}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                tx.status === 'success' || tx.status === 'completed'
                                  ? 'success'
                                  : tx.status === 'failed'
                                    ? 'danger'
                                    : 'warning'
                              }
                            >
                              {TX_STATUS_VI[tx.status] ?? tx.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {formatDateTime(tx.created_at)}
                          </TableCell>
                        </TableRow>
                      ),
                    )}
                  </TableBody>
                </Table>
              </div>
              <Pagination
                page={txPage}
                totalPages={transactions.total_pages ?? 1}
                total={transactions.total}
                limit={txLimit}
                onLimitChange={nextLimit => {
                  setTxLimit(nextLimit);
                  setTxPage(1);
                }}
                onPageChange={setTxPage}
              />
            </>
          )}
        </div>
      </div>

      {/* A98: Màn xác nhận duyệt rút tiền */}
      {approvingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-card p-6 shadow-xl border space-y-4">
            <h3 className="text-lg font-bold">Xác nhận duyệt rút tiền</h3>
            {approveError && (
              <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-3 text-xs text-destructive">
                {approveError}
              </div>
            )}
            <div className="rounded-lg bg-muted/40 p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Người nhận:</span>
                <span className="font-semibold">
                  {typeof approvingItem.user_id === 'object'
                    ? approvingItem.user_id?.full_name
                    : approvingItem.user_id}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Số tiền rút:</span>
                <span className="font-bold text-green-600">{formatVND(approvingItem.amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Phí rút:</span>
                <span className="font-semibold text-muted-foreground">0₫ (Miễn phí)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Ngân hàng:</span>
                <span className="font-medium">{approvingItem.bank_account?.bank_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Số tài khoản:</span>
                <span className="font-mono font-medium">
                  {approvingItem.bank_account?.account_number}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Tên thụ hưởng:</span>
                <span className="font-medium">{approvingItem.bank_account?.account_name}</span>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Vui lòng kiểm tra kỹ thông tin trước khi xác nhận. Sau khi duyệt, hệ thống sẽ trừ số
              dư ví và gửi thông báo tới thợ.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="outline"
                onClick={() => {
                  setApprovingItem(null);
                  setApproveError(null);
                }}
              >
                Hủy bỏ
              </Button>
              <Button
                className="bg-green-600 hover:bg-green-700 text-white"
                loading={process.isPending}
                onClick={() => {
                  setApproveError(null);
                  process.mutate(
                    { id: approvingItem._id, action: 'approve' },
                    {
                      onSuccess: () => {
                        setApprovingItem(null);
                        setApproveError(null);
                      },
                      onError: (err: any) => {
                        setApproveError(
                          err?.response?.data?.message ||
                            err?.message ||
                            'Duyệt chuyển khoản thất bại',
                        );
                      },
                    },
                  );
                }}
              >
                Xác nhận duyệt chuyển khoản
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
