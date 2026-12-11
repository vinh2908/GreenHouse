'use client';

import { useState, useMemo } from 'react';
import {
  useSendTargetedNotification,
  useAdminSentNotifications,
  useAdminUsers,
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
import { formatDateTime } from '@/lib/utils';
import { PromptDialog } from '@/components/common/prompt-dialog';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

type NotificationAudience = 'all' | 'customers' | 'helpers' | 'user';

const AUDIENCE_OPTIONS: Array<{ value: NotificationAudience; label: string; desc: string }> = [
  { value: 'all', label: 'Toàn hệ thống', desc: 'Tất cả người dùng đang hoạt động' },
  { value: 'customers', label: 'Chỉ Khách hàng', desc: 'Tất cả tài khoản có vai trò Khách hàng' },
  { value: 'helpers', label: 'Chỉ Thợ', desc: 'Tất cả tài khoản có vai trò Thợ' },
  { value: 'user', label: 'Một người dùng cụ thể', desc: 'Chọn 1 tài khoản cụ thể để gửi' },
];

const AUDIENCE_LABEL: Record<string, string> = {
  all: 'Toàn hệ thống',
  customers: 'Chỉ Khách hàng',
  helpers: 'Chỉ Thợ',
  user: 'Cá nhân',
  auto: 'Hệ thống tự động',
};

const SOURCE_FILTER_OPTIONS = [
  { value: 'all', label: 'Tất cả nguồn' },
  { value: 'admin', label: 'Admin gửi' },
  { value: 'auto', label: 'Hệ thống tự động' },
];

interface GroupedNotificationItem {
  id: string;
  title: string;
  body: string;
  type: string;
  source: 'admin' | 'auto';
  audience: string;
  target_user: { _id: string; full_name: string; phone: string } | null;
  recipient_count: number;
  created_at: string;
}

export default function BroadcastPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const sendNotification = useSendTargetedNotification();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<NotificationAudience>('all');
  const [userSearchInput, setUserSearchInput] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<{
    _id: string;
    full_name: string;
    phone: string;
  } | null>(null);

  const [sourceFilter, setSourceFilter] = useState('all');
  const [historySearchInput, setHistorySearchInput] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [confirmSend, setConfirmSend] = useState(false);

  const { data: userCandidates, isLoading: loadingUsers } = useAdminUsers({
    search: userSearch || undefined,
    page: 1,
    limit: 10,
  });

  const {
    data: history,
    isLoading: historyLoading,
    isError: historyError,
    refetch: refetchHistory,
  } = useAdminSentNotifications({
    page,
    limit,
    type: 'all',
    source: sourceFilter,
    search: historySearch || undefined,
    grouped: true,
  });

  const groupedNotifications: GroupedNotificationItem[] = useMemo(() => {
    if (!history?.notifications) return [];
    return history.notifications.map((n: any) => ({
      id: String(n._id),
      title: n.title,
      body: n.body,
      type: n.type,
      source: n.source === 'admin' ? 'admin' : 'auto',
      audience: n.audience || (n.recipient_count === 1 ? 'user' : 'all'),
      target_user: n.target_user ?? null,
      recipient_count: n.recipient_count ?? 1,
      created_at: n.created_at,
    }));
  }, [history]);

  const canSubmit =
    !readOnlyAdmin &&
    Boolean(title.trim()) &&
    Boolean(body.trim()) &&
    (audience !== 'user' || Boolean(selectedUser?._id));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setConfirmSend(true);
  };

  const confirmMessage = useMemo(() => {
    if (audience === 'all') return 'Gửi thông báo này tới TẤT CẢ người dùng đang hoạt động?';
    if (audience === 'customers') return 'Gửi thông báo này tới TẤT CẢ Khách hàng?';
    if (audience === 'helpers') return 'Gửi thông báo này tới TẤT CẢ Thợ đối tác?';
    return `Gửi thông báo này riêng cho ${selectedUser?.full_name || 'người dùng'} (${selectedUser?.phone || ''})?`;
  }, [audience, selectedUser]);

  const handleConfirmSend = () => {
    setConfirmSend(false);
    sendNotification.mutate(
      {
        title: title.trim(),
        body: body.trim(),
        audience,
        target_user_id: audience === 'user' ? selectedUser?._id : undefined,
      },
      {
        onSuccess: () => {
          setTitle('');
          setBody('');
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Gửi thông báo</h1>
        <p className="text-muted-foreground">
          Gửi thông báo theo đối tượng mục tiêu (Toàn hệ thống, Khách hàng, Thợ hoặc Cá nhân) và xem
          trước nội dung trước khi gửi
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-base">Soạn thông báo</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-4">
              {/* Target audience */}
              <div className="space-y-2">
                <p className="text-sm font-medium">Đối tượng nhận</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {AUDIENCE_OPTIONS.map(opt => {
                    const active = audience === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={readOnlyAdmin}
                        onClick={() => setAudience(opt.value)}
                        className={`text-left rounded-lg border p-3 transition-colors ${
                          active
                            ? 'border-primary bg-primary/5 ring-1 ring-primary'
                            : 'hover:bg-muted/40'
                        }`}
                      >
                        <p className="text-sm font-semibold">{opt.label}</p>
                        <p className="text-xs text-muted-foreground">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Individual user picker */}
              {audience === 'user' && (
                <div className="rounded-lg border bg-muted/20 p-3 space-y-2">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">
                    Chọn người nhận cụ thể
                  </p>
                  <div className="flex gap-2">
                    <Input
                      placeholder="Tìm theo tên hoặc số điện thoại..."
                      value={userSearchInput}
                      onChange={e => setUserSearchInput(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          setUserSearch(userSearchInput.trim());
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setUserSearch(userSearchInput.trim())}
                    >
                      Tìm
                    </Button>
                  </div>
                  {selectedUser && (
                    <div className="flex items-center justify-between rounded border bg-background px-3 py-1.5 text-sm">
                      <span>
                        Đã chọn: <b>{selectedUser.full_name}</b> ({selectedUser.phone})
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedUser(null)}
                        className="text-xs text-muted-foreground hover:underline"
                      >
                        Bỏ chọn
                      </button>
                    </div>
                  )}
                  {loadingUsers ? (
                    <p className="text-xs text-muted-foreground">Đang tìm người dùng...</p>
                  ) : userCandidates?.users?.length ? (
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {userCandidates.users.map((u: any) => (
                        <button
                          key={u._id}
                          type="button"
                          onClick={() =>
                            setSelectedUser({
                              _id: u._id,
                              full_name: u.full_name || 'Người dùng',
                              phone: u.phone || u.email || '',
                            })
                          }
                          className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex justify-between hover:bg-background ${
                            selectedUser?._id === u._id ? 'bg-primary/10 font-semibold' : ''
                          }`}
                        >
                          <span>{u.full_name || 'Chưa đặt tên'}</span>
                          <span className="font-mono text-muted-foreground">{u.phone}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Không tìm thấy người dùng.</p>
                  )}
                </div>
              )}

              <Input
                label="Tiêu đề"
                value={title}
                maxLength={120}
                onChange={e => setTitle(e.target.value)}
                placeholder="VD: Thông báo bảo trì hệ thống tối nay..."
                disabled={readOnlyAdmin}
                required
              />
              <div className="space-y-1">
                <label htmlFor="body" className="text-sm font-medium leading-none">
                  Nội dung
                </label>
                <textarea
                  id="body"
                  value={body}
                  maxLength={1000}
                  onChange={e => setBody(e.target.value)}
                  disabled={readOnlyAdmin}
                  placeholder="Nhập nội dung thông báo rõ ràng cho người dùng..."
                  required
                  rows={5}
                  className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </div>

              {sendNotification.isSuccess && (
                <p className="text-sm text-green-600">
                  Đã gửi tới {sendNotification.data.sent.toLocaleString('vi-VN')} người dùng (
                  {AUDIENCE_LABEL[sendNotification.data.audience] ?? sendNotification.data.audience}
                  ).
                </p>
              )}
              {sendNotification.isError && (
                <p className="text-sm text-destructive">
                  {(sendNotification.error as any)?.response?.data?.message ||
                    'Gửi thất bại, thử lại sau.'}
                </p>
              )}

              <Button type="submit" disabled={!canSubmit || sendNotification.isPending}>
                {sendNotification.isPending
                  ? 'Đang gửi…'
                  : audience === 'all'
                    ? 'Gửi tới toàn hệ thống'
                    : audience === 'customers'
                      ? 'Gửi tới Khách hàng'
                      : audience === 'helpers'
                        ? 'Gửi tới Thợ'
                        : 'Gửi tới người dùng đã chọn'}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Live Preview Card */}
        <Card className="lg:col-span-2 h-fit">
          <CardHeader>
            <CardTitle className="text-base">Xem trước hiển thị trên app</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="rounded-xl border bg-muted/20 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-semibold text-primary">GreenHouse · Thông báo</span>
                <span>Vừa xong</span>
              </div>
              <p className="font-semibold text-sm break-words">
                {title.trim() || 'Tiêu đề thông báo sẽ hiện ở đây'}
              </p>
              <p className="text-xs text-muted-foreground whitespace-pre-wrap break-words">
                {body.trim() || 'Nội dung chi tiết thông báo sẽ hiển thị tại đây...'}
              </p>
            </div>
            <div className="text-xs text-muted-foreground space-y-1">
              <p>
                Đối tượng: <b className="text-foreground">{AUDIENCE_LABEL[audience] ?? audience}</b>
              </p>
              {audience === 'user' && (
                <p>
                  Người nhận:{' '}
                  <b className="text-foreground">
                    {selectedUser
                      ? `${selectedUser.full_name} (${selectedUser.phone})`
                      : 'Chưa chọn'}
                  </b>
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* History */}
      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3">
          <CardTitle className="text-base">Lịch sử thông báo</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={e => {
                e.preventDefault();
                setHistorySearch(historySearchInput.trim());
                setPage(1);
              }}
              className="flex gap-2"
            >
              <Input
                placeholder="Tìm tiêu đề, nội dung..."
                value={historySearchInput}
                onChange={e => setHistorySearchInput(e.target.value)}
                className="w-52"
              />
              <Button type="submit" variant="outline" size="sm">
                Tìm
              </Button>
            </form>
            <Select
              options={SOURCE_FILTER_OPTIONS}
              value={sourceFilter}
              onChange={e => {
                setSourceFilter(e.target.value);
                setPage(1);
              }}
              className="w-44"
            />
          </div>
        </CardHeader>
        <CardContent>
          {historyLoading ? (
            <Loading />
          ) : historyError ? (
            <ErrorRetry
              message="Không thể tải lịch sử thông báo"
              onRetry={() => refetchHistory()}
            />
          ) : !groupedNotifications.length ? (
            <EmptyState message="Chưa có thông báo nào phù hợp" />
          ) : (
            <>
              <div className="overflow-x-auto w-full">
                <Table className="min-w-[760px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nội dung</TableHead>
                      <TableHead>Nguồn gửi</TableHead>
                      <TableHead>Người nhận / Đối tượng</TableHead>
                      <TableHead>Thời gian</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {groupedNotifications.map(n => (
                      <TableRow key={n.id}>
                        <TableCell>
                          <div className="font-medium">{n.title}</div>
                          <div className="text-sm text-muted-foreground line-clamp-2">{n.body}</div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={n.source === 'admin' ? 'default' : 'secondary'}>
                            {n.source === 'admin' ? 'Admin gửi' : 'Hệ thống tự động'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {n.recipient_count === 1 ? (
                            <div>
                              <span className="font-medium">
                                {n.target_user?.full_name || 'Người dùng'}
                              </span>
                              {n.target_user?.phone && (
                                <span className="text-xs text-muted-foreground font-mono ml-1.5">
                                  ({n.target_user.phone})
                                </span>
                              )}
                              <div className="text-xs text-muted-foreground">1 người nhận</div>
                            </div>
                          ) : (
                            <div>
                              <span className="font-semibold text-primary">
                                {n.recipient_count.toLocaleString('vi-VN')} người nhận
                              </span>
                              <div className="text-xs text-muted-foreground">
                                {AUDIENCE_LABEL[n.audience] ?? 'Đợt gửi thông báo'}
                              </div>
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-sm">
                          {formatDateTime(n.created_at)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination
                page={history.page ?? page}
                totalPages={history.total_pages ?? 1}
                total={history.total}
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

      {confirmSend && (
        <PromptDialog
          title="Xác nhận gửi thông báo"
          message={confirmMessage}
          confirmLabel="Xác nhận gửi"
          requireInput={false}
          onSubmit={handleConfirmSend}
          onClose={() => setConfirmSend(false)}
        />
      )}
    </div>
  );
}
