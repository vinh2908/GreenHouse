'use client';

import { useState } from 'react';
import {
  useAdminLoyaltyAccounts,
  useAdminLoyaltyUser,
  useAdminAdjustLoyalty,
  AdminLoyaltyAccountListItem,
} from '@/hooks/use-admin';
import { PromptDialog } from '@/components/common/prompt-dialog';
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';
import { formatDateTime } from '@/lib/utils';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

const LOYALTY_TX_TYPE_VI: Record<string, string> = {
  earn: 'Tích điểm',
  redeem: 'Đổi điểm',
  adjust: 'Điều chỉnh',
  refund: 'Hoàn điểm',
  expire: 'Hết hạn',
};

export default function AdminLoyaltyPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [selectedAccount, setSelectedAccount] = useState<AdminLoyaltyAccountListItem | null>(null);
  const [pointsInput, setPointsInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [message, setMessage] = useState('');
  const [confirmAdjust, setConfirmAdjust] = useState(false);

  const {
    data: accountsData,
    isLoading: accountsLoading,
    isError: accountsError,
    refetch: refetchAccounts,
  } = useAdminLoyaltyAccounts({
    search: search || undefined,
    page,
    limit,
  });
  const accounts = accountsData?.accounts ?? [];

  const selectedId = selectedAccount?.user_id || '';
  const {
    data: loyalty,
    isLoading: loyaltyLoading,
    isError: loyaltyError,
    refetch: refetchLoyalty,
  } = useAdminLoyaltyUser(selectedId || undefined);
  const adjust = useAdminAdjustLoyalty();

  const account = loyalty?.account;
  const history = loyalty?.recent_history ?? [];

  const handleStartAdjust = () => {
    const points = Number(pointsInput);
    if (!selectedId || !Number.isInteger(points) || points === 0) {
      setMessage('Nhập số điểm là số nguyên khác 0 (dương = cộng, âm = trừ).');
      return;
    }
    if (!noteInput.trim()) {
      setMessage('Vui lòng nhập lý do điều chỉnh điểm thưởng.');
      return;
    }
    const currentPoints = account?.points_balance ?? 0;
    if (currentPoints + points < 0) {
      setMessage(
        `Không thể trừ vượt quá số dư hiện tại (${currentPoints.toLocaleString('vi-VN')} điểm).`,
      );
      return;
    }
    setMessage('');
    setConfirmAdjust(true);
  };

  const executeAdjust = () => {
    const points = Number(pointsInput);
    adjust.mutate(
      { userId: selectedId, points, note: noteInput.trim() },
      {
        onSuccess: () => {
          setMessage(
            `Đã ${points > 0 ? 'cộng' : 'trừ'} ${Math.abs(points).toLocaleString('vi-VN')} điểm.`,
          );
          setPointsInput('');
          setNoteInput('');
        },
        onError: (e: any) => {
          setMessage(e?.response?.data?.message || 'Điều chỉnh điểm thất bại. Thử lại sau.');
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Quản lý điểm thưởng Loyalty</h1>
        <p className="text-muted-foreground">
          Theo dõi hạng thành viên, số dư điểm, tổng tích/trừ và điều chỉnh điểm kèm nhật ký
        </p>
      </div>

      {/* Loyalty Accounts List */}
      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3">
          <div>
            <CardTitle>
              Danh sách tài khoản điểm thưởng (
              {accountsLoading ? 'Đang tải...' : (accountsData?.total ?? 0).toLocaleString('vi-VN')}
              )
            </CardTitle>
          </div>
          <form
            onSubmit={e => {
              e.preventDefault();
              setSearch(searchInput.trim());
              setPage(1);
            }}
            className="flex gap-2"
          >
            <Input
              placeholder="Tìm tên, số điện thoại, email..."
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              className="w-64"
            />
            <Button type="submit" variant="outline">
              Tìm
            </Button>
          </form>
        </CardHeader>
        <CardContent className="p-0">
          {accountsLoading ? (
            <Loading />
          ) : accountsError ? (
            <ErrorRetry
              message="Không thể tải danh sách tài khoản điểm thưởng"
              onRetry={() => refetchAccounts()}
            />
          ) : accounts.length === 0 ? (
            <EmptyState message="Chưa có tài khoản điểm thưởng nào phù hợp." />
          ) : (
            <>
              <div className="overflow-x-auto w-full">
                <Table className="min-w-[760px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Khách hàng / Người dùng</TableHead>
                      <TableHead>Hạng</TableHead>
                      <TableHead className="text-right">Điểm hiện có</TableHead>
                      <TableHead className="text-right">Điểm tích lũy</TableHead>
                      <TableHead className="text-right">Tổng đã cộng</TableHead>
                      <TableHead className="text-right">Tổng đã dùng/trừ</TableHead>
                      <TableHead className="text-right">Thao tác</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {accounts.map(acc => {
                      const isSel = selectedId === acc.user_id;
                      return (
                        <TableRow key={acc.user_id} className={isSel ? 'bg-primary/5' : undefined}>
                          <TableCell>
                            <p className="font-medium">{acc.full_name || 'Chưa đặt tên'}</p>
                            <p className="text-xs text-muted-foreground font-mono">
                              {acc.phone || acc.email || acc.user_id}
                            </p>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">{acc.tier_label}</Badge>
                          </TableCell>
                          <TableCell className="text-right font-bold text-primary">
                            {acc.points_balance.toLocaleString('vi-VN')}
                          </TableCell>
                          <TableCell className="text-right">
                            {acc.lifetime_points.toLocaleString('vi-VN')}
                          </TableCell>
                          <TableCell className="text-right text-emerald-700">
                            +{acc.total_earned.toLocaleString('vi-VN')}
                          </TableCell>
                          <TableCell className="text-right text-muted-foreground">
                            −{acc.total_deducted.toLocaleString('vi-VN')}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant={isSel ? 'default' : 'outline'}
                              onClick={() => {
                                setSelectedAccount(acc);
                                setMessage('');
                              }}
                            >
                              {isSel ? 'Đang chọn' : 'Chi tiết & điều chỉnh'}
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <Pagination
                page={page}
                totalPages={accountsData?.total_pages ?? 1}
                total={accountsData?.total}
                limit={limit}
                onLimitChange={nextLimit => {
                  setLimit(nextLimit);
                  setPage(1);
                }}
                onPageChange={setPage}
              />
            </>
          )}
        </CardContent>
      </Card>

      {/* Selected account detail & adjustment */}
      {selectedId && (
        <>
          {loyaltyLoading ? (
            <Loading />
          ) : loyaltyError ? (
            <ErrorRetry
              message="Không tải được chi tiết điểm thưởng của người dùng này"
              onRetry={() => refetchLoyalty()}
            />
          ) : !account ? (
            <EmptyState message="Không tải được tài khoản điểm của người dùng này" />
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>
                    {selectedAccount?.full_name ?? selectedId} —{' '}
                    {account.points_balance.toLocaleString('vi-VN')} điểm
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex flex-wrap gap-2 items-center">
                    <Badge>{account.tier_label}</Badge>
                    <span className="text-sm text-muted-foreground">
                      Tích lũy: {account.lifetime_points.toLocaleString('vi-VN')} điểm
                    </span>
                    {account.next_tier_at != null && (
                      <span className="text-sm text-muted-foreground">
                        Cần thêm {account.points_to_next_tier.toLocaleString('vi-VN')} điểm để lên
                        hạng
                      </span>
                    )}
                  </div>
                  {!readOnlyAdmin && (
                    <div className="flex flex-col sm:flex-row gap-2 mt-4">
                      <Input
                        placeholder="Số điểm (vd: 100 để cộng, -50 để trừ)"
                        value={pointsInput}
                        onChange={e => setPointsInput(e.target.value)}
                        type="number"
                      />
                      <Input
                        placeholder="Lý do điều chỉnh (bắt buộc)"
                        value={noteInput}
                        onChange={e => setNoteInput(e.target.value)}
                      />
                      <Button onClick={handleStartAdjust} disabled={adjust.isPending}>
                        {adjust.isPending ? 'Đang điều chỉnh...' : 'Điều chỉnh'}
                      </Button>
                    </div>
                  )}
                  {message && <p className="text-sm mt-2">{message}</p>}
                  {adjust.isError && !message && (
                    <p className="text-sm text-destructive mt-2">Điều chỉnh điểm thất bại.</p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Lịch sử điểm gần đây</CardTitle>
                </CardHeader>
                <CardContent>
                  {history.length === 0 ? (
                    <EmptyState message="Chưa có giao dịch điểm nào" />
                  ) : (
                    <div className="overflow-x-auto w-full">
                      <Table className="min-w-[500px]">
                        <TableHeader>
                          <TableRow>
                            <TableHead>Thời gian</TableHead>
                            <TableHead>Loại</TableHead>
                            <TableHead>Điểm</TableHead>
                            <TableHead>Số dư sau</TableHead>
                            <TableHead>Ghi chú</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {history.map(tx => (
                            <TableRow key={tx._id}>
                              <TableCell className="text-sm text-muted-foreground">
                                {formatDateTime(tx.created_at)}
                              </TableCell>
                              <TableCell>
                                <Badge variant="secondary">
                                  {LOYALTY_TX_TYPE_VI[tx.type] ?? tx.type}
                                </Badge>
                              </TableCell>
                              <TableCell
                                className={
                                  tx.points > 0
                                    ? 'text-green-600 font-medium'
                                    : 'text-red-600 font-medium'
                                }
                              >
                                {tx.points > 0 ? '+' : ''}
                                {tx.points.toLocaleString('vi-VN')}
                              </TableCell>
                              <TableCell>{tx.balance_after.toLocaleString('vi-VN')}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">
                                {tx.note ?? '—'}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </>
      )}

      {confirmAdjust && (
        <PromptDialog
          title="Xác nhận điều chỉnh điểm thưởng"
          message={`Người dùng: ${selectedAccount?.full_name ?? selectedId} (${selectedAccount?.phone || selectedAccount?.email || 'N/A'})\n\n• Thay đổi: ${Number(pointsInput) > 0 ? '+' : ''}${Number(pointsInput).toLocaleString('vi-VN')} điểm\n• Số dư hiện tại: ${(account?.points_balance ?? 0).toLocaleString('vi-VN')} điểm\n• Số dư sau điều chỉnh: ${((account?.points_balance ?? 0) + Number(pointsInput)).toLocaleString('vi-VN')} điểm\n• Lý do: "${noteInput.trim()}"`}
          confirmLabel={adjust.isPending ? 'Đang điều chỉnh...' : 'Xác nhận điều chỉnh'}
          requireInput={false}
          onSubmit={() => {
            setConfirmAdjust(false);
            executeAdjust();
          }}
          onClose={() => setConfirmAdjust(false)}
        />
      )}
    </div>
  );
}
