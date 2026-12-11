'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import {
  useAdminReviews,
  useAdminReplyReview,
  useAdminDeleteReview,
  useSetReviewVisibility,
  useResolveReviewAppeal,
  useBulkReviewVisibility,
} from '@/hooks/use-admin';
import {
  Button,
  Input,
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
  Select,
} from '@/components/ui';
import { DateRangeFilter, DateRangeValue } from '@/components/common/date-range-filter';
import { downloadCsvFromApi, formatDateTime } from '@/lib/utils';
import { PromptDialog } from '@/components/common/prompt-dialog';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

const RATING_OPTIONS = [
  { value: '', label: 'Tất cả sao' },
  { value: '1', label: '1 sao' },
  { value: '2', label: '2 sao' },
  { value: '3', label: '3 sao trở xuống' },
  { value: '4', label: '4 sao trở lên' },
  { value: '5', label: '5 sao' },
];

const VISIBILITY_OPTIONS = [
  { value: '', label: 'Tất cả hiển thị' },
  { value: 'false', label: 'Đang hiển thị' },
  { value: 'true', label: 'Đã ẩn' },
];

const APPEAL_OPTIONS = [
  { value: '', label: 'Tất cả kháng nghị' },
  { value: 'pending', label: 'Kháng nghị chờ xử lý' },
  { value: 'upheld', label: 'Đã chấp nhận kháng nghị' },
  { value: 'rejected', label: 'Đã bác kháng nghị' },
];

const REVIEW_TAG_VI: Record<string, string> = {
  professional: 'Chuyên nghiệp',
  careful: 'Cẩn thận',
  fast: 'Nhanh chóng',
  friendly: 'Thân thiện',
  punctual: 'Đúng giờ',
  clean: 'Sạch sẽ',
  polite: 'Lịch sự',
  thorough: 'Kỹ lưỡng',
  experienced: 'Kinh nghiệm',
  enthusiastic: 'Nhiệt tình',
  dedicated: 'Tận tâm',
  honest: 'Trung thực',
  on_time: 'Đúng giờ',
  well_equipped: 'Đủ dụng cụ',
  good_attitude: 'Thái độ tốt',
};

function translateReviewTag(tag: string): string {
  const key = tag.trim().toLowerCase();
  return REVIEW_TAG_VI[key] ?? tag;
}

function StarRating({ rating }: { rating: number }) {
  return (
    <span className="text-yellow-500 font-medium">
      {'★'.repeat(Math.round(rating))}
      {'☆'.repeat(5 - Math.round(rating))}
      <span className="ml-1 text-foreground text-sm">{rating.toFixed(1)}</span>
    </span>
  );
}

interface ReviewRow {
  _id: string;
  customer_id: { full_name: string } | null;
  helper_id: { full_name: string } | null;
  rating: number;
  comment?: string;
  tags?: string[];
  helper_reply?: string;
  admin_reply?: string;
  is_hidden?: boolean;
  created_at: string;
  appeal_status?: string;
  appeal_reason?: string;
}

export default function ReviewsPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const [minRating, setMinRating] = useState<number | undefined>(undefined);
  const [maxRating, setMaxRating] = useState<number | undefined>(undefined);
  const [ratingFilter, setRatingFilter] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState('');
  const [appealFilter, setAppealFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeValue>({ preset: 'all' });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<{ is_hidden: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);

  const { data, isLoading, isError, refetch } = useAdminReviews({
    min_rating: minRating,
    max_rating: maxRating,
    is_hidden: visibilityFilter || undefined,
    appeal_status: appealFilter || undefined,
    search: search || undefined,
    from: dateRange.from,
    to: dateRange.to,
    page,
    limit,
  });

  const replyMutation = useAdminReplyReview();
  const deleteMutation = useAdminDeleteReview();
  const setVisibility = useSetReviewVisibility();
  const resolveAppeal = useResolveReviewAppeal();
  const bulkVisibility = useBulkReviewVisibility();

  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [appealDecisionTarget, setAppealDecisionTarget] = useState<{
    id: string;
    decision: 'upheld' | 'rejected';
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const reviews: ReviewRow[] = data?.reviews ?? [];
  const allVisibleSelected = reviews.length > 0 && reviews.every(r => selectedIds.includes(r._id));

  const handleRatingFilter = (value: string) => {
    setRatingFilter(value);
    setPage(1);
    setSelectedIds([]);
    if (!value) {
      setMinRating(undefined);
      setMaxRating(undefined);
    } else if (value === '3') {
      setMinRating(undefined);
      setMaxRating(3);
    } else if (value === '4') {
      setMinRating(4);
      setMaxRating(undefined);
    } else {
      setMinRating(Number(value));
      setMaxRating(Number(value));
    }
  };

  const handleExportCsv = async () => {
    setExporting(true);
    setActionError(null);
    setFeedbackMsg(null);
    try {
      const res = await downloadCsvFromApi(
        '/admin/export/csv/reviews',
        {
          min_rating: minRating,
          max_rating: maxRating,
          is_hidden: visibilityFilter || undefined,
          appeal_status: appealFilter || undefined,
          search: search || undefined,
          from: dateRange.from,
          to: dateRange.to,
        },
        'danh-gia.csv',
      );
      setFeedbackMsg(
        res.truncated
          ? `Cảnh báo: Có ${res.total.toLocaleString('vi-VN')} đánh giá phù hợp, hệ thống xuất tối đa ${res.limit.toLocaleString('vi-VN')} dòng đầu tiên (${res.filename}).`
          : `Đã xuất ${res.count.toLocaleString('vi-VN')} đánh giá ra ${res.filename}.`,
      );
    } catch (err: any) {
      setActionError(err?.response?.data?.message || 'Không thể xuất CSV đánh giá.');
    } finally {
      setExporting(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(prev => prev.filter(id => !reviews.some(r => r._id === id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...reviews.map(r => r._id)])));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Quản lý Đánh giá</h1>
          <p className="text-muted-foreground">
            {isLoading ? (
              'Đang tải số liệu...'
            ) : (
              <>
                Tổng cộng{' '}
                <span className="font-semibold text-foreground">
                  {(data?.total ?? 0).toLocaleString('vi-VN')}
                </span>{' '}
                đánh giá
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {selectedIds.length > 0 && !readOnlyAdmin && (
            <>
              <Button variant="outline" onClick={() => setBulkAction({ is_hidden: true })}>
                Ẩn hàng loạt ({selectedIds.length})
              </Button>
              <Button variant="outline" onClick={() => setBulkAction({ is_hidden: false })}>
                Hiện hàng loạt ({selectedIds.length})
              </Button>
            </>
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

      {/* Filters */}
      <div className="space-y-3">
        <form
          onSubmit={e => {
            e.preventDefault();
            setSearch(searchInput.trim());
            setPage(1);
            setSelectedIds([]);
          }}
          className="flex flex-wrap gap-3"
        >
          <div className="flex-1 min-w-[200px]">
            <Input
              placeholder="Tìm nhận xét, khách hàng, thợ..."
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
            />
          </div>
          <Select
            options={RATING_OPTIONS}
            value={ratingFilter}
            onChange={e => handleRatingFilter(e.target.value)}
            className="w-40"
          />
          <Select
            options={VISIBILITY_OPTIONS}
            value={visibilityFilter}
            onChange={e => {
              setVisibilityFilter(e.target.value);
              setPage(1);
              setSelectedIds([]);
            }}
            className="w-44"
          />
          <Select
            options={APPEAL_OPTIONS}
            value={appealFilter}
            onChange={e => {
              setAppealFilter(e.target.value);
              setPage(1);
              setSelectedIds([]);
            }}
            className="w-48"
          />
          <Button type="submit" variant="outline">
            Tìm kiếm
          </Button>
          {(search ||
            ratingFilter ||
            visibilityFilter ||
            appealFilter ||
            dateRange.preset !== 'all') && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSearch('');
                setSearchInput('');
                setRatingFilter('');
                setMinRating(undefined);
                setMaxRating(undefined);
                setVisibilityFilter('');
                setAppealFilter('');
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

      {feedbackMsg && (
        <div className="rounded-lg border bg-card px-4 py-2.5 text-sm flex justify-between items-center">
          <span>{feedbackMsg}</span>
          <button onClick={() => setFeedbackMsg(null)} className="text-xs hover:underline">
            Đóng
          </button>
        </div>
      )}

      {actionError && (
        <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-3 text-sm text-destructive flex justify-between items-center">
          <span>{actionError}</span>
          <button
            onClick={() => setActionError(null)}
            className="text-xs font-semibold hover:underline"
          >
            Đóng
          </button>
        </div>
      )}

      <div className="rounded-lg border bg-card overflow-hidden max-w-full">
        {isLoading ? (
          <Loading />
        ) : isError ? (
          <ErrorRetry message="Không thể tải danh sách đánh giá" onRetry={() => refetch()} />
        ) : !reviews.length ? (
          <EmptyState message="Chưa có đánh giá nào" />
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
                          aria-label="Chọn tất cả đánh giá"
                          className="h-4 w-4 accent-primary cursor-pointer"
                        />
                      </TableHead>
                    )}
                    <TableHead>Khách hàng</TableHead>
                    <TableHead>Thợ</TableHead>
                    <TableHead>Đánh giá</TableHead>
                    <TableHead>Nhận xét & Thẻ</TableHead>
                    <TableHead>Phản hồi thợ</TableHead>
                    <TableHead>Ngày đánh giá</TableHead>
                    <TableHead>Kháng nghị</TableHead>
                    {!readOnlyAdmin && <TableHead>Thao tác</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reviews.map(r => (
                    <TableRow key={r._id} className={r.is_hidden ? 'opacity-60' : undefined}>
                      {!readOnlyAdmin && (
                        <TableCell>
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(r._id)}
                            onChange={() => toggleSelect(r._id)}
                            aria-label={`Chọn đánh giá ${r._id}`}
                            className="h-4 w-4 accent-primary cursor-pointer"
                          />
                        </TableCell>
                      )}
                      <TableCell>
                        <p className="text-sm font-medium">{r.customer_id?.full_name ?? '—'}</p>
                      </TableCell>
                      <TableCell>
                        <p className="text-sm font-medium">{r.helper_id?.full_name ?? '—'}</p>
                      </TableCell>
                      <TableCell>
                        <StarRating rating={r.rating} />
                        {r.is_hidden && (
                          <span className="ml-2 text-xs bg-destructive/10 text-destructive px-1.5 py-0.5 rounded">
                            Đã ẩn
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="max-w-[220px]">
                          {r.comment && (
                            <p className="text-sm text-muted-foreground line-clamp-2">
                              {r.comment}
                            </p>
                          )}
                          {r.tags?.length ? (
                            <div className="flex gap-1 flex-wrap mt-1">
                              {r.tags.map(t => (
                                <span
                                  key={t}
                                  className="text-xs bg-secondary text-secondary-foreground px-1.5 py-0.5 rounded"
                                >
                                  {translateReviewTag(t)}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        {r.helper_reply ? (
                          <p className="text-sm text-muted-foreground italic max-w-[180px] line-clamp-2">
                            &ldquo;{r.helper_reply}&rdquo;
                          </p>
                        ) : (
                          <span className="text-muted-foreground text-sm">—</span>
                        )}
                        {r.admin_reply && (
                          <p className="text-sm text-muted-foreground italic max-w-[180px] line-clamp-2 mt-1">
                            Admin: &ldquo;{r.admin_reply}&rdquo;
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDateTime(r.created_at)}
                      </TableCell>
                      <TableCell className="text-sm">
                        {r.appeal_status === 'pending' ? (
                          <span className="text-amber-600 font-medium">
                            Chờ xử lý{r.appeal_reason ? `: ${r.appeal_reason}` : ''}
                          </span>
                        ) : r.appeal_status === 'upheld' ? (
                          <span className="text-green-600">Đã chấp nhận</span>
                        ) : r.appeal_status === 'rejected' ? (
                          <span className="text-muted-foreground">Đã bác</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                        {r.is_hidden ? (
                          <span className="ml-1 text-xs bg-red-100 text-red-700 px-1.5 py-0.5 rounded">
                            Đã ẩn
                          </span>
                        ) : null}
                      </TableCell>
                      {!readOnlyAdmin && (
                        <TableCell>
                          <div className="flex flex-col gap-1.5 min-w-[140px]">
                            {replyingId === r._id ? (
                              <>
                                <Input
                                  value={replyText}
                                  onChange={e => setReplyText(e.target.value)}
                                  placeholder="Phản hồi thay mặt nền tảng..."
                                />
                                <div className="flex gap-1.5">
                                  <Button
                                    size="sm"
                                    disabled={!replyText.trim() || replyMutation.isPending}
                                    onClick={() => {
                                      setActionError(null);
                                      replyMutation.mutate(
                                        { id: r._id, reply: replyText.trim() },
                                        {
                                          onSuccess: () => {
                                            setReplyingId(null);
                                            setReplyText('');
                                          },
                                          onError: (err: any) => {
                                            setActionError(
                                              err?.response?.data?.message ||
                                                err?.message ||
                                                'Không thể gửi phản hồi',
                                            );
                                          },
                                        },
                                      );
                                    }}
                                  >
                                    Gửi
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setReplyingId(null);
                                      setReplyText('');
                                    }}
                                  >
                                    Hủy
                                  </Button>
                                </div>
                              </>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setReplyingId(r._id);
                                  setReplyText('');
                                }}
                              >
                                Trả lời
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={setVisibility.isPending}
                              onClick={() => {
                                setActionError(null);
                                setVisibility.mutate(
                                  { id: r._id, hidden: !r.is_hidden },
                                  {
                                    onError: (err: any) => {
                                      setActionError(
                                        err?.response?.data?.message ||
                                          err?.message ||
                                          'Không thể thay đổi trạng thái ẩn/hiện đánh giá',
                                      );
                                    },
                                  },
                                );
                              }}
                            >
                              {r.is_hidden ? 'Hiện lại' : 'Ẩn'}
                            </Button>
                            {r.appeal_status === 'pending' && (
                              <>
                                <button
                                  className="text-xs border rounded px-2 py-1 text-green-700 hover:bg-green-50"
                                  disabled={resolveAppeal.isPending}
                                  onClick={() =>
                                    setAppealDecisionTarget({ id: r._id, decision: 'upheld' })
                                  }
                                >
                                  Chấp nhận KN
                                </button>
                                <button
                                  className="text-xs border rounded px-2 py-1 hover:bg-muted"
                                  disabled={resolveAppeal.isPending}
                                  onClick={() =>
                                    setAppealDecisionTarget({ id: r._id, decision: 'rejected' })
                                  }
                                >
                                  Bác KN
                                </button>
                              </>
                            )}
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={deleteMutation.isPending}
                              onClick={() => setDeleteTargetId(r._id)}
                            >
                              Xoá
                            </Button>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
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

      {appealDecisionTarget && (
        <PromptDialog
          title={
            appealDecisionTarget.decision === 'upheld'
              ? 'Chấp nhận kháng nghị'
              : 'Bác bỏ kháng nghị'
          }
          message={
            appealDecisionTarget.decision === 'upheld'
              ? 'Bạn có chắc chắn muốn chấp nhận kháng nghị này? Đánh giá này sẽ được ẩn khỏi trang thợ.'
              : 'Bạn có chắc chắn muốn bác bỏ kháng nghị này? Đánh giá sẽ được giữ nguyên.'
          }
          confirmLabel={appealDecisionTarget.decision === 'upheld' ? 'Chấp nhận' : 'Bác kháng nghị'}
          requireInput={false}
          onSubmit={() => {
            const target = appealDecisionTarget;
            setAppealDecisionTarget(null);
            setActionError(null);
            resolveAppeal.mutate(
              { id: target.id, decision: target.decision },
              {
                onError: (err: any) => {
                  setActionError(
                    err?.response?.data?.message ||
                      err?.message ||
                      'Không thể xử lý quyết định kháng nghị',
                  );
                },
              },
            );
          }}
          onClose={() => setAppealDecisionTarget(null)}
        />
      )}

      {deleteTargetId && (
        <PromptDialog
          title="Xoá đánh giá"
          message="Xoá vĩnh viễn đánh giá này? Khách sẽ không còn thấy nó."
          confirmLabel="Xoá"
          requireInput={false}
          onSubmit={() => {
            const id = deleteTargetId;
            setDeleteTargetId(null);
            deleteMutation.mutate(id, {
              onError: (err: any) => {
                setActionError(
                  err?.response?.data?.message || err?.message || 'Không thể xoá đánh giá',
                );
              },
            });
          }}
          onClose={() => setDeleteTargetId(null)}
        />
      )}

      {bulkAction && (
        <PromptDialog
          title={
            bulkAction.is_hidden
              ? `Ẩn ${selectedIds.length} đánh giá đã chọn`
              : `Hiện lại ${selectedIds.length} đánh giá đã chọn`
          }
          message={`Xác nhận ${bulkAction.is_hidden ? 'ẩn' : 'hiển thị lại'} ${selectedIds.length} đánh giá đang chọn và cập nhật lại điểm đánh giá trung bình của thợ liên quan?`}
          label="Ghi chú kiểm duyệt (tùy chọn)"
          placeholder="Nhập lý do..."
          confirmLabel={
            bulkAction.is_hidden
              ? `Ẩn ${selectedIds.length} đánh giá`
              : `Hiện ${selectedIds.length} đánh giá`
          }
          requireInput={false}
          loading={bulkVisibility.isPending}
          onSubmit={reason => {
            const targetHidden = bulkAction.is_hidden;
            setBulkAction(null);
            setActionError(null);
            bulkVisibility.mutate(
              {
                review_ids: selectedIds,
                is_hidden: targetHidden,
                reason: reason || undefined,
              },
              {
                onSuccess: res => {
                  setSelectedIds([]);
                  setFeedbackMsg(
                    `Đã ${targetHidden ? 'ẩn' : 'hiện lại'} ${res.updated_count} đánh giá.`,
                  );
                },
                onError: (err: any) => {
                  setActionError(
                    err?.response?.data?.message ||
                      err?.message ||
                      'Không thể cập nhật hiển thị hàng loạt',
                  );
                },
              },
            );
          }}
          onClose={() => setBulkAction(null)}
        />
      )}
    </div>
  );
}
