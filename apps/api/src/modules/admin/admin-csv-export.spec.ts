import { AdminCsvExportService } from './admin-csv-export.service';
import { buildUtf8BomCsv, toCsvCell } from './admin-audit.service';

describe('AdminCsvExportService (Commercial Upgrade Item 3)', () => {
  it('adds UTF-8 BOM and neutralizes CSV formula injection characters', () => {
    expect(toCsvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(toCsvCell('+1234')).toBe("'+1234");
    expect(toCsvCell('Nguyễn Văn A, Đà Nẵng')).toBe('"Nguyễn Văn A, Đà Nẵng"');

    const buf = buildUtf8BomCsv(['Họ tên', 'Số tiền'], [['=SUM(A1)', 100000]]);
    expect(buf[0]).toBe(0xef);
    expect(buf[1]).toBe(0xbb);
    expect(buf[2]).toBe(0xbf);
    const str = buf.toString('utf8');
    expect(str).toContain('Họ tên,Số tiền');
    expect(str).toContain("'=SUM(A1),100000");
  });

  it('exports filtered jobs CSV and reports truncation when total exceeds safe limit', async () => {
    const jobQueryChain = {
      populate: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([
        {
          _id: '507f1f77bcf86cd799439011',
          title: 'Dọn dẹp chung cư',
          service_id: { name: 'Giúp việc theo giờ' },
          customer_id: { full_name: 'Khách A', phone: '0332209577' },
          helper_id: { full_name: 'Thợ B', phone: '0365290805' },
          total_price: 200000,
          platform_fee: 30000,
          status: 'completed',
          payment_status: 'paid',
          requested_tier: 'plus',
          address: { district: 'Hải Châu', city: 'Đà Nẵng' },
          created_at: new Date('2026-12-10T03:00:00Z'),
        },
      ]),
    };

    const jobModel = {
      countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(6500) }),
      find: jest.fn().mockReturnValue(jobQueryChain),
    } as any;
    const auditSvc = {
      getMaxCsvExportRows: jest.fn().mockResolvedValue(5000),
    } as any;

    const svc = new AdminCsvExportService(
      {} as any,
      {} as any,
      jobModel,
      {} as any,
      {} as any,
      auditSvc,
    );

    const res = await svc.exportJobsCsv({
      status: 'completed',
      from: '2026-12-01',
      to: '2026-12-12',
    });

    expect(res.total).toBe(6500);
    expect(res.exported).toBe(1);
    expect(res.limit).toBe(5000);
    expect(res.truncated).toBe(true);
    expect(res.filename).toMatch(/^don-hang-.*\.csv$/);
    expect(jobModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'completed',
        created_at: expect.objectContaining({
          $gte: expect.any(Date),
          $lte: expect.any(Date),
        }),
      }),
    );

    const text = res.buffer.toString('utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain('Mã đơn,Tiêu đề,Dịch vụ');
    expect(text).toContain('Hoàn thành');
    expect(text).toContain('0332209577');
  });
});
