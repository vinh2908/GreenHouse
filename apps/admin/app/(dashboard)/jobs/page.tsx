'use client';

import { Suspense, useState, useEffect } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Download } from 'lucide-react';
import { useAdminJobs } from '@/hooks/use-admin';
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
import { STATUS_BADGE, STATUS_VI } from './status';

const JOB_STATUS_OPTIONS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'draft', label: 'Nháp' },
  { value: 'open', label: 'Mở' },
  { value: 'receiving_quotes', label: 'Đang nhận đăng ký' },
  { value: 'quote_selected', label: 'Đã chọn thợ' },
  { value: 'confirmed', label: 'Đã xác nhận' },
  { value: 'helper_on_the_way', label: 'Thợ trên đường' },
  { value: 'helper_arrived', label: 'Thợ đã đến' },
  { value: 'in_progress', label: 'Đang làm' },
  { value: 'pending_review', label: 'Chờ nghiệm thu' },
  { value: 'completed', label: 'Hoàn thành' },
  { value: 'cancelled', label: 'Đã hủy' },
  { value: 'disputed', label: 'Tranh chấp' },
  { value: 'expired', label: 'Đã hết hạn' },
  { value: 'refunded', label: 'Đã hoàn tiền' },
];

const VALID_STATUSES = new Set(JOB_STATUS_OPTIONS.map(o => o.value).filter(Boolean));

function normalizeStatus(raw: string | null | undefined): string {
  if (!raw) return '';
  const lower = raw.trim().toLowerCase();
  return VALID_STATUSES.has(lower) ? lower : '';
}

function JobsContent() {
  const searchParams = useSearchParams();
  const initialStatus = normalizeStatus(searchParams?.get('status'));
  const [status, setStatus] = useState(initialStatus);
  const [atRisk, setAtRisk] = useState(false);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeValue>({ preset: 'all' });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  useEffect(() => {
    const qStatus = searchParams?.get('status');
    if (qStatus !== null && qStatus !== undefined) {
      setStatus(normalizeStatus(qStatus));
      setPage(1);
    }
  }, [searchParams]);

  const { data, isLoading, isError, refetch } = useAdminJobs({
    status: status || undefined,
    search: search || undefined,
    at_risk: atRisk || undefined,
    from: dateRange.from,
    to: dateRange.to,
    page,
    limit,
  });

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearch(searchInput.trim());
    setPage(1);
  };

  const handleExportCsv = async () => {
    setExporting(true);
    setExportMsg(null);
    try {
      const res = await downloadCsvFromApi(
        '/admin/export/csv/jobs',
        {
          status: status || undefined,
          search: search || undefined,
          at_risk: atRisk || undefined,
          from: dateRange.from,
          to: dateRange.to,
        },
        'don-hang.csv',
      );
      setExportMsg(
        res.truncated
          ? `Cảnh báo: Có ${res.total.toLocaleString('vi-VN')} đơn phù hợp, hệ thống xuất tối đa ${res.limit.toLocaleString('vi-VN')} đơn đầu tiên (${res.filename}).`
          : `Đã xuất ${res.count.toLocaleString('vi-VN')} đơn hàng ra ${res.filename}.`,
      );
    } catch (err: any) {
      setExportMsg(err?.response?.data?.message || 'Không thể xuất CSV đơn hàng.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Quản lý Đơn hàng</h1>
          <p className="text-muted-foreground">
            {isLoading ? (
              'Đang tải số liệu...'
            ) : (
              <>
                Tổng cộng{' '}
                <span className="font-semibold text-foreground">
                  {(data?.total ?? 0).toLocaleString('vi-VN')}
                </span>{' '}
                đơn hàng
              </>
            )}
          </p>
        </div>
        <Button variant="outline" onClick={handleExportCsv} disabled={exporting} className="gap-2">
          <Download className="h-4 w-4" />
          {exporting ? 'Đang xuất CSV...' : 'Xuất CSV'}
        </Button>
      </div>

      {exportMsg && (
        <div className="rounded-lg border bg-card px-4 py-2.5 text-sm">{exportMsg}</div>
      )}

      {/* Filters */}
      <div className="space-y-3">
        <form onSubmit={handleSearch} className="flex gap-3 flex-wrap items-center">
          <div className="flex-1 min-w-[220px]">
            <Input
              placeholder="Tìm theo mã đơn, tiêu đề, tên/SĐT khách hoặc thợ..."
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
            />
          </div>
          <Select
            options={JOB_STATUS_OPTIONS}
            value={status}
            onChange={e => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="w-52"
          />
          <label className="inline-flex items-center gap-2 text-sm px-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={atRisk}
              onChange={e => {
                setAtRisk(e.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 accent-primary"
            />
            <span>Đơn có rủi ro / SOS</span>
          </label>
          <Button type="submit" variant="outline">
            Tìm kiếm
          </Button>
          {(search || status || atRisk || dateRange.preset !== 'all') && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setSearch('');
                setSearchInput('');
                setStatus('');
                setAtRisk(false);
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

      <div className="rounded-lg border bg-card overflow-hidden max-w-full">
        {isLoading ? (
          <Loading />
        ) : isError ? (
          <ErrorRetry
            message="Không thể tải danh sách đơn hàng. Vui lòng thử lại."
            onRetry={() => refetch()}
          />
        ) : !data?.jobs?.length ? (
          <EmptyState message="Không tìm thấy đơn hàng nào" />
        ) : (
          <>
            <div className="overflow-x-auto w-full">
              <Table className="min-w-[820px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Mã & Tiêu đề</TableHead>
                    <TableHead>Khách hàng</TableHead>
                    <TableHead>Thợ</TableHead>
                    <TableHead>Dịch vụ</TableHead>
                    <TableHead>Giá trị</TableHead>
                    <TableHead>Trạng thái</TableHead>
                    <TableHead>Ngày tạo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.jobs.map(
                    (job: {
                      _id: string;
                      title: string;
                      customer_id: { full_name: string; phone: string } | null;
                      helper_id: { full_name: string; phone: string } | null;
                      service_id: { name: string } | null;
                      custom_service_name?: string;
                      total_price?: number;
                      status: string;
                      address: { district: string; city: string };
                      created_at: string;
                    }) => (
                      <TableRow key={job._id}>
                        <TableCell>
                          <div>
                            <Link
                              href={`/jobs/${job._id}`}
                              className="block font-medium max-w-[220px] truncate hover:underline"
                            >
                              {job.title}
                            </Link>
                            <p className="text-xs text-muted-foreground">
                              #{job._id.slice(-6)} · {job.address?.district}, {job.address?.city}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div>
                            <p className="text-sm">{job.customer_id?.full_name ?? '—'}</p>
                            <p className="text-xs text-muted-foreground font-mono">
                              {job.customer_id?.phone}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell>
                          {job.helper_id ? (
                            <div>
                              <p className="text-sm">{job.helper_id.full_name}</p>
                              <p className="text-xs text-muted-foreground font-mono">
                                {job.helper_id.phone}
                              </p>
                            </div>
                          ) : (
                            <span className="text-muted-foreground text-sm">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <span className="text-sm">
                            {job.service_id?.name || job.custom_service_name || '—'}
                          </span>
                        </TableCell>
                        <TableCell className="text-sm font-medium">
                          {typeof job.total_price === 'number' && job.total_price > 0
                            ? formatVND(job.total_price)
                            : '—'}
                        </TableCell>
                        <TableCell>
                          <Badge variant={STATUS_BADGE[job.status] ?? 'secondary'}>
                            {STATUS_VI[job.status] ?? job.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {formatDateTime(job.created_at)}
                        </TableCell>
                      </TableRow>
                    ),
                  )}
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
              }}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </div>
  );
}

export default function JobsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <JobsContent />
    </Suspense>
  );
}
