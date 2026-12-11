'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useAnalyticsReport } from '@/hooks/use-admin';
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  StatCard,
  Button,
  Loading,
  ErrorRetry,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '@/components/ui';
import { DateRangeFilter, DateRangeValue } from '@/components/common/date-range-filter';
import { downloadCsvFromApi, formatVND } from '@/lib/utils';

const STATUS_VI: Record<string, string> = {
  draft: 'Nháp',
  open: 'Mở',
  receiving_quotes: 'Nhận đăng ký',
  quote_selected: 'Đã chọn thợ',
  confirmed: 'Đã xác nhận',
  helper_on_the_way: 'Thợ trên đường',
  helper_arrived: 'Thợ đã đến',
  in_progress: 'Đang làm',
  pending_review: 'Chờ nghiệm thu',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
  disputed: 'Tranh chấp',
  expired: 'Đã hết hạn',
  refunded: 'Đã hoàn tiền',
};

export default function AnalyticsPage() {
  const [dateRange, setDateRange] = useState<DateRangeValue>({ preset: 'all' });
  const rangeParams =
    dateRange.from || dateRange.to ? { from: dateRange.from, to: dateRange.to } : undefined;
  const { data: report, isLoading, isError, refetch } = useAnalyticsReport(rangeParams);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const handleExportCsv = async () => {
    setExporting(true);
    setExportMessage(null);
    try {
      const res = await downloadCsvFromApi(
        '/analytics/export/csv',
        rangeParams ?? {},
        'bao-cao-thong-ke.csv',
      );
      setExportMessage(`Đã xuất báo cáo (${res.filename}).`);
    } catch (err: any) {
      setExportMessage(
        err?.response?.data?.message || 'Không thể xuất CSV báo cáo. Vui lòng thử lại.',
      );
    } finally {
      setExporting(false);
    }
  };

  if (isLoading) return <Loading />;
  if (isError) {
    return (
      <ErrorRetry message="Không thể tải dữ liệu thống kê & báo cáo" onRetry={() => refetch()} />
    );
  }

  const revenue = report?.revenue ?? { gross: 0, refunds: 0, fees: 0, net: 0 };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Thống kê & Báo cáo</h1>
          <p className="text-muted-foreground">
            Báo cáo doanh thu thực (payment − refund − commission), hiệu suất dịch vụ, thợ và khách
            hàng
          </p>
        </div>
        <Button onClick={handleExportCsv} disabled={exporting} className="gap-2">
          <Download className="h-4 w-4" />
          {exporting ? 'Đang xuất CSV...' : 'Xuất CSV báo cáo'}
        </Button>
      </div>

      {exportMessage && (
        <div className="rounded-lg border bg-card px-4 py-2.5 text-sm text-foreground">
          {exportMessage}
        </div>
      )}

      <Card>
        <CardContent className="pt-4 pb-4">
          <DateRangeFilter value={dateRange} onChange={setDateRange} />
        </CardContent>
      </Card>

      {/* Financial summary cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
        <StatCard title="Doanh thu ròng" value={formatVND(revenue.net)} />
        <StatCard title="Tổng thu thanh toán" value={formatVND(revenue.gross)} />
        <StatCard title="Hoàn tiền khách" value={formatVND(revenue.refunds)} />
        <StatCard title="Phí nền tảng / Hoa hồng" value={formatVND(revenue.fees)} />
        <StatCard title="Người dùng mới" value={(report?.new_users ?? 0).toLocaleString('vi-VN')} />
      </div>

      {/* Revenue by month chart + daily revenue table */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Doanh thu ròng theo tháng</CardTitle>
          </CardHeader>
          <CardContent>
            {report?.revenue_by_month?.length ? (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={report.revenue_by_month}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    tickFormatter={v => `${(v / 1_000_000).toFixed(0)}M`}
                  />
                  <Tooltip formatter={(v: number) => [formatVND(v), 'Doanh thu ròng']} />
                  <Bar dataKey="total" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[240px] flex items-center justify-center text-sm text-muted-foreground">
                Chưa có dữ liệu doanh thu theo tháng
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              Doanh thu theo ngày (
              {dateRange.from || dateRange.to ? 'theo bộ lọc' : '30 ngày gần nhất'})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="max-h-[265px] overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Ngày</TableHead>
                    <TableHead className="text-right">Số GD</TableHead>
                    <TableHead className="text-right">Tổng thu</TableHead>
                    <TableHead className="text-right">Hoàn + Phí</TableHead>
                    <TableHead className="text-right">Doanh thu ròng</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report?.revenue_by_day?.length ? (
                    report.revenue_by_day.map(row => (
                      <TableRow key={row.date}>
                        <TableCell className="font-mono text-xs">{row.date}</TableCell>
                        <TableCell className="text-right">{row.count}</TableCell>
                        <TableCell className="text-right">{formatVND(row.gross)}</TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {formatVND(row.refunds + row.fees)}
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {formatVND(row.net)}
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                        Không có giao dịch trong khoảng đã chọn
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Jobs by service + Jobs by status */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Đơn hàng theo dịch vụ</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Dịch vụ</TableHead>
                  <TableHead className="text-right">Tổng đơn</TableHead>
                  <TableHead className="text-right">Hoàn thành</TableHead>
                  <TableHead className="text-right">Đã hủy</TableHead>
                  <TableHead className="text-right">Giá trị hoàn thành</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report?.jobs_by_service?.length ? (
                  report.jobs_by_service.map(row => (
                    <TableRow key={row.service_id}>
                      <TableCell className="font-medium">{row.service_name}</TableCell>
                      <TableCell className="text-right">{row.total_jobs}</TableCell>
                      <TableCell className="text-right text-emerald-700 font-medium">
                        {row.completed_jobs}
                      </TableCell>
                      <TableCell className="text-right text-red-600">
                        {row.cancelled_jobs}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {formatVND(row.total_price_sum)}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                      Chưa có dữ liệu đơn theo dịch vụ
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Đơn hàng theo trạng thái & Đánh giá dịch vụ</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <div>
              <h3 className="text-xs font-semibold uppercase text-muted-foreground mb-2">
                Phân bố trạng thái
              </h3>
              {report?.jobs_by_status?.length ? (
                <div className="space-y-2">
                  {report.jobs_by_status.map(s => {
                    const max = Math.max(...report.jobs_by_status.map(x => x.count), 1);
                    return (
                      <div key={s.status} className="flex items-center gap-3">
                        <span className="text-sm w-36 shrink-0">
                          {STATUS_VI[s.status] ?? s.status}
                        </span>
                        <div className="flex-1 bg-muted rounded-full h-2 overflow-hidden">
                          <div
                            className="h-full bg-primary rounded-full"
                            style={{ width: `${Math.min((s.count / max) * 100, 100)}%` }}
                          />
                        </div>
                        <span className="text-sm font-medium w-12 text-right">
                          {s.count.toLocaleString('vi-VN')}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Chưa có dữ liệu trạng thái</p>
              )}
            </div>

            {report?.rating_by_service?.length ? (
              <div>
                <h3 className="text-xs font-semibold uppercase text-muted-foreground mb-2">
                  Điểm đánh giá theo dịch vụ
                </h3>
                <div className="space-y-1.5 text-sm">
                  {report.rating_by_service.map(r => (
                    <div key={r.service_id} className="flex items-center justify-between">
                      <span>{r.service_name}</span>
                      <span className="font-medium">
                        {r.avg_rating?.toFixed(1)} ★ ({r.review_count ?? 0} đánh giá)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* Top helpers & Top customers */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Thợ hoạt động nhiều nhất</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Thợ</TableHead>
                  <TableHead>Số điện thoại</TableHead>
                  <TableHead className="text-right">Đánh giá</TableHead>
                  <TableHead className="text-right">Đơn hoàn thành</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report?.top_helpers?.length ? (
                  report.top_helpers.map((h, i) => (
                    <TableRow key={h._id || i}>
                      <TableCell className="font-medium">{h.full_name || 'Thợ đối tác'}</TableCell>
                      <TableCell className="text-muted-foreground">{h.phone || '—'}</TableCell>
                      <TableCell className="text-right">
                        {Number(h.rating || 0).toFixed(1)} ★
                      </TableCell>
                      <TableCell className="text-right font-semibold text-emerald-700">
                        {h.completed_jobs}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center py-8 text-muted-foreground">
                      Chưa có dữ liệu thợ nổi bật
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Khách hàng đặt nhiều nhất</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Khách hàng</TableHead>
                  <TableHead>Số điện thoại</TableHead>
                  <TableHead className="text-right">Tổng đơn / Xong</TableHead>
                  <TableHead className="text-right">Tổng chi tiêu</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report?.top_customers?.length ? (
                  report.top_customers.map(c => (
                    <TableRow key={c.customer_id}>
                      <TableCell className="font-medium">{c.full_name || 'Khách hàng'}</TableCell>
                      <TableCell className="text-muted-foreground">{c.phone || '—'}</TableCell>
                      <TableCell className="text-right">
                        {c.total_jobs} / <span className="font-medium">{c.completed_jobs}</span>
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        {formatVND(c.total_spent || 0)}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center py-8 text-muted-foreground">
                      Chưa có dữ liệu khách hàng
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
