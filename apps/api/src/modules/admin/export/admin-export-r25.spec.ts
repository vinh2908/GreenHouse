/**
 * R25 Phần 5 — Admin xuất Excel: 1 file .xlsx nhiều sheet, tiếng Việt đúng dấu,
 * số tiền là SỐ (không phải text). Chạy không cần MongoDB.
 */
import { AdminExportService } from './admin-export.service';
import { buildXlsx, crc32 } from './xlsx-writer';

/** Đọc lại ZIP "stored" do buildXlsx sinh ra → map tên file → nội dung */
function unzipStored(buf: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const crc = buf.readUInt32LE(i + 14);
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extraLen = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString('utf8');
    const data = buf.subarray(i + 30 + nameLen + extraLen, i + 30 + nameLen + extraLen + size);
    expect(method).toBe(0);
    expect(crc32(data)).toBe(crc);
    out[name] = data.toString('utf8');
    i += 30 + nameLen + extraLen + size;
  }
  expect(buf.readUInt32LE(buf.length - 22)).toBe(0x06054b50);
  return out;
}

describe('R25 Phần 5 — xlsx writer', () => {
  it('sinh workbook hợp lệ: số là ô số, chữ tiếng Việt giữ nguyên dấu', () => {
    const buf = buildXlsx([
      {
        name: 'Đơn hàng',
        headers: ['Tiêu đề', 'Tổng tiền (₫)', 'Ngày tạo'],
        rows: [['Sửa điện & nước <gấp>', 304000, new Date(Date.UTC(2026, 10, 29, 3, 5))]],
      },
    ]);
    const files = unzipStored(buf);
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining([
        '[Content_Types].xml',
        '_rels/.rels',
        'xl/workbook.xml',
        'xl/styles.xml',
        'xl/worksheets/sheet1.xml',
      ]),
    );
    expect(files['xl/workbook.xml']).toContain('name="Đơn hàng"');
    const sheet = files['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('<c r="B2" s="1"><v>304000</v></c>'); // số, định dạng #,##0
    expect(sheet).toContain('Sửa điện &amp; nước &lt;gấp&gt;');
    expect(sheet).toContain('29/11/2026 10:05'); // giờ Việt Nam
  });
});

describe('R25 Phần 5 — AdminExportService', () => {
  it('đủ 10 bảng yêu cầu (+ sheet giao dịch), dùng lại hàm list có sẵn', async () => {
    const page = (key: string, items: any[]) => async (p: number) =>
      p === 1 ? { [key]: items, total_pages: 1 } : { [key]: [], total_pages: 1 };
    const adminService: any = {
      getJobs: jest.fn(async (status?: string, _s?: string, p = 1) =>
        page('jobs', [
          {
            _id: 'j1',
            title: 'Sửa ống nước',
            status: status ?? 'completed',
            customer_id: { full_name: 'Chị Mai', phone: '0901' },
            helper_id: { full_name: 'Anh Tuấn' },
            service_id: { name: 'Sửa ống nước & Thông cống' },
            contract: { total_price: 304000, platform_fee: 45600 },
            created_at: new Date(),
          },
        ])(p),
      ),
      getHelpers: jest.fn(page('helpers', [{ user_id: { full_name: 'Anh Tuấn' }, rating: 4.8 }])),
      getUsers: jest.fn(page('users', [{ full_name: 'Chị Mai', roles: ['customer'] }])),
      getSosBackupHistory: jest.fn(page('requests', [])),
    };
    const services: Record<string, any> = {
      AnalyticsService: {
        getRevenuePerMonth: jest.fn(async () => [{ month: '2026-11', total: 1000 }]),
      },
      PaymentsService: { getAllTransactions: jest.fn(page('transactions', [])) },
      MonthlyContractsService: { adminListContracts: jest.fn(page('contracts', [])) },
      VouchersService: { adminList: jest.fn(page('vouchers', [])) },
      ClaimsService: { adminList: jest.fn(page('claims', [])) },
      ReviewsService: { getAllReviews: jest.fn(page('reviews', [{ rating: 5 }])) },
    };
    const moduleRef: any = { get: (cls: any) => services[cls.name] };
    const svc = new AdminExportService(adminService, moduleRef);

    const files = unzipStored(await svc.buildWorkbook());
    const wb = files['xl/workbook.xml'];
    for (const sheet of [
      'Đơn hàng',
      'Doanh thu',
      'Thợ',
      'Khách hàng',
      'Khiếu nại',
      'Hợp đồng tháng',
      'Voucher',
      'Yêu cầu bồi thường',
      'SOS Backup',
      'Đánh giá',
    ]) {
      expect(wb).toContain(`name="${sheet}"`);
    }
    expect(adminService.getJobs).toHaveBeenCalledWith('disputed', undefined, 1, 200);
    expect(files['xl/worksheets/sheet1.xml']).toContain('<v>304000</v>');
    expect(svc.fileName(new Date(Date.UTC(2026, 10, 29, 3, 5)))).toBe(
      'greenhouse-admin-20261129-1005.xlsx',
    );
  });
});
