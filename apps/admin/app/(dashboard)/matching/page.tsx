'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  useOptimalHelpers,
  useMatchBatch,
  useAssignHelper,
  useMatchingOpenJobs,
  useMatchingHistory,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';
import { formatDate, formatDateTime, formatVND } from '@/lib/utils';
import { useIsReadOnlyAdmin } from '@/stores/auth.store';

const TIER_VI: Record<string, string> = {
  standard: 'Thường',
  plus: 'Plus',
  premium: 'Premium',
};

export default function AdminMatchingPage() {
  const readOnlyAdmin = useIsReadOnlyAdmin();
  const [jobIdInput, setJobIdInput] = useState('');
  const [jobId, setJobId] = useState('');
  const {
    data: openJobs,
    isLoading: openJobsLoading,
    isError: openJobsError,
    refetch: refetchOpenJobs,
  } = useMatchingOpenJobs(50);
  const { data: history, isLoading: historyLoading } = useMatchingHistory(20);
  const { data: matches, isLoading, isError, refetch } = useOptimalHelpers(jobId || undefined);
  const batch = useMatchBatch();
  const assignMutation = useAssignHelper();
  const [batchResult, setBatchResult] = useState<{
    total_matched: number;
    matrix_size: string;
    matches: any[];
  } | null>(null);
  const [assignConfirm, setAssignConfirm] = useState<{
    jobId: string;
    helperId: string;
    helperName: string;
    jobTitle: string;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );

  const runBatch = () => {
    setBatchResult(null);
    batch.mutate(undefined, {
      onSuccess: d => setBatchResult(d),
    });
  };

  const handleAssignSubmit = () => {
    if (!assignConfirm) return;
    assignMutation.mutate(
      { jobId: assignConfirm.jobId, helperId: assignConfirm.helperId },
      {
        onSuccess: () => {
          setAssignConfirm(null);
          setFeedback({
            type: 'success',
            message: `Đã gán thợ ${assignConfirm.helperName} thành công!`,
          });
          refetch();
          refetchOpenJobs();
        },
        onError: (err: any) => {
          setAssignConfirm(null);
          setFeedback({
            type: 'error',
            message: err?.response?.data?.message || 'Gán thợ thất bại. Vui lòng kiểm tra lại.',
          });
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Ghép thợ tối ưu (Hungarian)</h1>
        <p className="text-muted-foreground">
          Chọn trực tiếp đơn chưa có thợ để chấm điểm gợi ý thợ phù hợp nhất hoặc chạy ghép hàng
          loạt
        </p>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Open jobs list */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle>Đơn đang chờ ghép thợ ({openJobs?.length ?? 0})</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Bấm chọn một đơn để tính toán danh sách thợ tối ưu ngay lập tức
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => refetchOpenJobs()}>
            Làm mới
          </Button>
        </CardHeader>
        <CardContent>
          {openJobsLoading ? (
            <Loading />
          ) : openJobsError ? (
            <ErrorRetry
              message="Không thể tải danh sách đơn đang chờ ghép"
              onRetry={() => refetchOpenJobs()}
            />
          ) : !openJobs?.length ? (
            <EmptyState message="Hiện không có đơn mở nào chưa có thợ nhận." />
          ) : (
            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <Table className="min-w-[740px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Đơn hàng</TableHead>
                    <TableHead>Khách hàng</TableHead>
                    <TableHead>Hạng yêu cầu</TableHead>
                    <TableHead>Lịch hẹn</TableHead>
                    <TableHead>Giá tạm tính</TableHead>
                    <TableHead className="text-right">Chọn</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {openJobs.map(j => {
                    const isSelected = jobId === j._id;
                    return (
                      <TableRow key={j._id} className={isSelected ? 'bg-primary/5' : undefined}>
                        <TableCell>
                          <Link href={`/jobs/${j._id}`} className="font-medium hover:underline">
                            {j.title}
                          </Link>
                          <p className="text-xs text-muted-foreground font-mono">
                            #{j._id.slice(-6)} · {j.service_id?.name || 'Dịch vụ'} ·{' '}
                            {j.address?.district || '—'}
                          </p>
                        </TableCell>
                        <TableCell className="text-sm">
                          {j.customer_id?.full_name || '—'}
                          {j.customer_id?.phone && (
                            <p className="text-xs text-muted-foreground font-mono">
                              {j.customer_id.phone}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">
                            {TIER_VI[j.requested_tier || 'standard'] ||
                              j.requested_tier ||
                              'Thường'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {j.preferred_date ? formatDate(j.preferred_date) : '—'}{' '}
                          {j.preferred_time_start || ''}
                        </TableCell>
                        <TableCell className="text-sm font-medium">
                          {j.total_price ? formatVND(j.total_price) : '—'}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant={isSelected ? 'default' : 'outline'}
                            onClick={() => {
                              setJobIdInput(j._id);
                              setJobId(j._id);
                            }}
                          >
                            {isSelected ? 'Đang chọn' : 'Xem thợ tối ưu'}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Single job optimal helpers */}
      <Card>
        <CardHeader>
          <CardTitle>Thợ tối ưu cho 1 đơn</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2">
            <Input
              placeholder="Chọn đơn phía trên hoặc nhập ID đơn hàng (job_id)..."
              value={jobIdInput}
              onChange={e => setJobIdInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') setJobId(jobIdInput.trim());
              }}
            />
            <Button onClick={() => setJobId(jobIdInput.trim())}>Xem kết quả ghép</Button>
          </div>
          {jobId && (
            <div className="mt-4">
              {isLoading ? (
                <Loading />
              ) : isError ? (
                <ErrorRetry
                  message="Không tải được kết quả ghép. Kiểm tra lại ID đơn."
                  onRetry={() => refetch()}
                />
              ) : !matches?.length ? (
                <EmptyState message="Không có thợ nào đủ điều kiện ghép cho đơn này (cần thợ đang trực tuyến và đã duyệt e-KYC)." />
              ) : (
                <div className="overflow-x-auto w-full">
                  <Table className="min-w-[700px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>#</TableHead>
                        <TableHead>Thợ</TableHead>
                        <TableHead>Đánh giá</TableHead>
                        <TableHead>Khoảng cách</TableHead>
                        <TableHead>Điểm ghép</TableHead>
                        <TableHead>Lý do xếp hạng</TableHead>
                        {!readOnlyAdmin && <TableHead className="text-right">Thao tác</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {matches.map((m, i) => (
                        <TableRow key={m.helper._id}>
                          <TableCell className="font-bold">{i + 1}</TableCell>
                          <TableCell>
                            <p className="font-medium">{m.helper.full_name}</p>
                            <p className="text-xs text-muted-foreground">{m.helper.phone}</p>
                            <p className="text-xs text-muted-foreground">
                              Đơn: {m.job.title} · {m.job.district}
                            </p>
                          </TableCell>
                          <TableCell>{m.helper.average_rating?.toFixed(1) ?? '—'} ★</TableCell>
                          <TableCell>
                            {m.helper.distance_km != null ? `${m.helper.distance_km} km` : '—'}
                          </TableCell>
                          <TableCell>
                            <Badge>{m.match_score?.toFixed(2) ?? '—'}</Badge>
                          </TableCell>
                          <TableCell>
                            <ul className="text-sm text-muted-foreground list-disc pl-4">
                              {m.match_reasons?.map((r, j) => (
                                <li key={j}>{r}</li>
                              ))}
                            </ul>
                          </TableCell>
                          {!readOnlyAdmin && (
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                disabled={assignMutation.isPending}
                                onClick={() =>
                                  setAssignConfirm({
                                    jobId: (m.job as any)?._id || jobId,
                                    helperId: m.helper._id,
                                    helperName: m.helper.full_name,
                                    jobTitle: m.job.title,
                                  })
                                }
                              >
                                Gán thợ này
                              </Button>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Batch Hungarian matching */}
      <Card>
        <CardHeader>
          <CardTitle>Ghép hàng loạt (toàn bộ đơn đang mở)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button onClick={runBatch} disabled={batch.isPending || readOnlyAdmin}>
            {batch.isPending ? 'Đang ghép...' : 'Chạy ghép hàng loạt'}
          </Button>
          {batch.isError && (
            <p className="text-sm text-destructive">
              {(batch.error as any)?.response?.data?.message || 'Chạy ghép hàng loạt thất bại.'}
            </p>
          )}
          {batchResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-3 text-sm">
                <Badge variant="success">Đã ghép tối ưu: {batchResult.total_matched} cặp</Badge>
                <Badge variant="outline">Ma trận: {batchResult.matrix_size}</Badge>
              </div>
              {batchResult.matches?.length ? (
                <div className="overflow-x-auto border rounded-lg">
                  <Table className="min-w-[700px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Đơn hàng</TableHead>
                        <TableHead>Thợ được ghép</TableHead>
                        <TableHead>Khoảng cách</TableHead>
                        <TableHead>Điểm ghép</TableHead>
                        <TableHead>Chi tiết điểm</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {batchResult.matches.map((m, idx) => (
                        <TableRow key={`${m.job._id}-${m.helper._id}-${idx}`}>
                          <TableCell>
                            <Link
                              href={`/jobs/${m.job._id}`}
                              className="font-medium hover:underline"
                            >
                              {m.job.title}
                            </Link>
                            <p className="text-xs text-muted-foreground">{m.job.district}</p>
                          </TableCell>
                          <TableCell>
                            <p className="font-medium">{m.helper.full_name}</p>
                            <p className="text-xs text-muted-foreground font-mono">
                              {m.helper.phone}
                            </p>
                          </TableCell>
                          <TableCell>{m.helper.distance_km} km</TableCell>
                          <TableCell>
                            <Badge>{Number(m.match_score || 0).toFixed(2)}</Badge>
                          </TableCell>
                          <TableCell>
                            <ul className="text-xs text-muted-foreground list-disc pl-4">
                              {(m.match_reasons || []).map((r: string, k: number) => (
                                <li key={k}>{r}</li>
                              ))}
                            </ul>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <EmptyState message="Không có cặp đơn – thợ nào phù hợp trong đợt ghép này." />
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent matching & assignment audit history */}
      <Card>
        <CardHeader>
          <CardTitle>Lịch sử ghép & gán thợ gần đây</CardTitle>
        </CardHeader>
        <CardContent>
          {historyLoading ? (
            <Loading />
          ) : !history?.length ? (
            <EmptyState message="Chưa có lịch sử chạy ghép hoặc gán thợ thủ công." />
          ) : (
            <div className="space-y-2">
              {history.map(item => (
                <div
                  key={item._id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
                >
                  <div>
                    <span className="font-medium">{item.target_label || item.action}</span>
                    <span className="text-xs text-muted-foreground ml-2">
                      bởi {item.admin_name}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(item.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {assignConfirm && (
        <PromptDialog
          title="Xác nhận gán thợ thủ công"
          message={`Bạn có chắc chắn muốn gán thợ ${assignConfirm.helperName} cho đơn #${assignConfirm.jobId.slice(-6)} ("${assignConfirm.jobTitle}")? Thao tác này sẽ tạo hợp đồng và chuyển đơn sang trạng thái ĐÃ XÁC NHẬN.`}
          confirmLabel={assignMutation.isPending ? 'Đang gán...' : 'Xác nhận gán'}
          requireInput={false}
          onSubmit={handleAssignSubmit}
          onClose={() => setAssignConfirm(null)}
        />
      )}
    </div>
  );
}
