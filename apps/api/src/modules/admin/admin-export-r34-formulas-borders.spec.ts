import ExcelJS from 'exceljs';
import {
  AdminExportDatasets,
  AdminExportService,
  buildSheetValuesMatrix,
} from './admin-export.service';
import { AdminSheetsSyncService } from './admin-sheets-sync.service';

function makeSampleDatasets(): AdminExportDatasets {
  return {
    jobs: [
      {
        id: 'j1',
        title: 'Dọn dẹp nhà',
        customer_name: 'Khách A',
        helper_name: 'Thợ 1',
        service_name: 'Dọn dẹp',
        address: 'Đà Nẵng',
        total_price: 600_000,
        platform_fee: 90_000,
        status: 'completed',
        payment_status: 'paid',
        created_at: new Date('2026-11-15T09:00:00Z'),
      },
      {
        id: 'j2',
        title: 'Sửa điện',
        customer_name: 'Khách B',
        helper_name: 'Chưa gán',
        service_name: 'Sửa điện',
        address: 'Đà Nẵng',
        total_price: 400_000,
        platform_fee: 60_000,
        status: 'open',
        payment_status: 'unpaid',
        created_at: new Date('2026-11-20T10:00:00Z'),
      },
    ],
    revenueTransactions: [
      {
        id: 'tx1',
        user_name: 'Khách A',
        type: 'payment',
        description: 'Thanh toán đơn 1',
        amount: 600_000,
        platform_fee: 90_000,
        status: 'completed',
        payment_status: 'paid',
        created_at: new Date('2026-11-15T09:30:00Z'),
      },
      {
        id: 'tx2',
        user_name: 'Khách B',
        type: 'payment',
        description: 'Thanh toán đơn 2',
        amount: 250_000,
        platform_fee: 37_500,
        status: 'pending',
        payment_status: 'unpaid',
        created_at: new Date('2026-11-21T11:00:00Z'),
      },
    ],
    helpers: [
      {
        id: 'h1',
        full_name: 'Thợ 1',
        phone: '0365290805',
        status: 'online',
        verification_status: 'approved',
        rating: 5,
        service_ids: ['svc1'],
        cancellations_last_7_days: 0,
        completed_jobs: 18,
        balance: 510_000,
        created_at: new Date('2026-10-01T00:00:00Z'),
      },
      {
        id: 'h2',
        full_name: 'Thợ 2',
        phone: '0334818713',
        status: 'offline',
        verification_status: 'pending',
        rating: 4,
        service_ids: ['svc1'],
        cancellations_last_7_days: 0,
        completed_jobs: 7,
        balance: 0,
        created_at: new Date('2026-11-01T00:00:00Z'),
      },
    ],
    customers: [
      {
        id: 'c1',
        full_name: 'Khách A',
        phone: '0332209577',
        email: 'a@test.vn',
        status: 'active',
        is_verified: 'Đã xác minh',
        total_jobs: 2,
        total_spent: 600_000,
        created_at: new Date('2026-10-05T00:00:00Z'),
      },
    ],
    disputes: [
      {
        id: 'd1',
        job_id: 'j2',
        job_title: 'Sửa điện',
        customer_name: 'Khách B',
        helper_name: 'Thợ 2',
        reason: 'Trễ hẹn',
        amount: 400_000,
        status: 'open',
        resolution_action: '',
        created_at: new Date('2026-11-22T08:00:00Z'),
      },
    ],
    monthlyContracts: [
      {
        id: 'mc1',
        title: 'HĐ tuần',
        customer_name: 'Khách A',
        helper_name: 'Thợ 1',
        monthly_salary: 3_000_000,
        platform_fee_percent: 15,
        schedule: '08:00–11:00',
        status: 'active',
        start_date: new Date('2026-11-01T00:00:00Z'),
        created_at: new Date('2026-11-01T00:00:00Z'),
      },
    ],
    vouchers: [
      {
        code: 'GH50K',
        description: 'Giảm 50k',
        discount_type: 'Số tiền cố định (VNĐ)',
        discount_value: 50_000,
        min_order_amount: 100_000,
        used_count: 1,
        total_usage_limit: 50,
        valid_from: new Date('2026-11-01T00:00:00Z'),
        valid_to: new Date('2026-12-31T00:00:00Z'),
        is_active: 'Đang kích hoạt',
        created_at: new Date('2026-11-01T00:00:00Z'),
      },
    ],
    claims: [],
    sosRequests: [
      {
        id: 's1',
        job_id: 'j1',
        job_title: 'Dọn dẹp nhà',
        customer_name: 'Khách A',
        original_helper: 'Thợ 1',
        replacement_helper: '',
        reason: 'Bận đột xuất',
        status: 'awaiting_customer',
        admin_attention: 'Có',
        created_at: new Date('2026-11-16T08:00:00Z'),
      },
    ],
    reviews: [
      {
        id: 'r1',
        job_id: 'j1',
        customer_name: 'Khách A',
        helper_name: 'Thợ 1',
        rating: 5,
        comment: 'Tốt',
        helper_reply: '',
        appeal_status: 'none',
        is_hidden: 'Hiển thị',
        created_at: new Date('2026-11-16T09:00:00Z'),
      },
    ],
  };
}

describe('R34 — Export borders (#94A3B8) and live formulas in Tổng kết & Doanh thu', () => {
  it('1. Excel uses #94A3B8 thin borders on cells and preserves TOTAL_TOP_BORDER (#334155 medium top)', async () => {
    const svc = Object.create(AdminExportService.prototype) as AdminExportService;
    const buffer = await svc.buildWorkbookBuffer(makeSampleDatasets());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);

    const summarySheet = wb.getWorksheet('Tổng kết')!;
    const dataCellBorder = summarySheet.getRow(5).getCell(1).border;
    expect(dataCellBorder?.top?.style).toBe('thin');
    expect(dataCellBorder?.top?.color?.argb).toBe('FF94A3B8');
    expect(dataCellBorder?.left?.color?.argb).toBe('FF94A3B8');
    expect(dataCellBorder?.bottom?.color?.argb).toBe('FF94A3B8');
    expect(dataCellBorder?.right?.color?.argb).toBe('FF94A3B8');

    const revSheet = wb.getWorksheet('Doanh thu')!;
    expect(revSheet.getRow(4).getCell(2).border?.top?.color?.argb).toBe('FF94A3B8');
    // Row 6 = TỔNG CỘNG (3 header/banner + 2 data rows)
    const totalBorder = revSheet.getRow(6).getCell(6).border;
    expect(totalBorder?.top?.style).toBe('medium');
    expect(totalBorder?.top?.color?.argb).toBe('FF334155');
  });

  it('2. Google Sheets sync uses #94A3B8 THIN_BORDER_SIDE and USER_ENTERED formulas', async () => {
    const prevEnv = {
      GOOGLE_SHEETS_CLIENT_EMAIL: process.env.GOOGLE_SHEETS_CLIENT_EMAIL,
      GOOGLE_SHEETS_PRIVATE_KEY: process.env.GOOGLE_SHEETS_PRIVATE_KEY,
      GOOGLE_SHEETS_SPREADSHEET_ID: process.env.GOOGLE_SHEETS_SPREADSHEET_ID,
    };
    process.env.GOOGLE_SHEETS_CLIENT_EMAIL = 'test@example.iam.gserviceaccount.com';
    process.env.GOOGLE_SHEETS_PRIVATE_KEY = 'fake-key';
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'fake-sheet-id';

    const datasets = makeSampleDatasets();
    const valueBatchCalls: any[] = [];
    const batchUpdateCalls: any[] = [];
    const fakeSheetsApi = {
      spreadsheets: {
        get: jest.fn().mockResolvedValue({
          data: {
            sheets: [
              'Tổng kết',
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
            ].map((title, idx) => ({
              properties: { sheetId: idx + 1, title },
              charts: [],
              bandedRanges: [],
            })),
          },
        }),
        values: {
          clear: jest.fn().mockResolvedValue({}),
          batchUpdate: jest.fn().mockImplementation(async (arg: any) => {
            valueBatchCalls.push(arg);
            return {};
          }),
        },
        batchUpdate: jest.fn().mockImplementation(async (arg: any) => {
          batchUpdateCalls.push(arg);
          return {};
        }),
      },
    };

    const syncSvc = new AdminSheetsSyncService(
      { buildExportDatasets: jest.fn().mockResolvedValue(datasets) } as any,
      {
        findOne: jest.fn().mockReturnValue({ lean: async () => null }),
        findOneAndUpdate: jest.fn().mockReturnValue({ exec: async () => ({}) }),
      } as any,
    );
    jest.spyOn(syncSvc as any, 'createSheetsClient').mockReturnValue(fakeSheetsApi as any);

    await syncSvc.syncToGoogleSheets();

    const firstFmtCall = batchUpdateCalls.find(c =>
      c.requestBody.requests.some((r: any) => r.updateBorders),
    );
    const borderReq = firstFmtCall.requestBody.requests.find((r: any) => r.updateBorders);
    // #94A3B8 -> R=148/255 (~0.58), G=163/255 (~0.639), B=184/255 (~0.722)
    expect(borderReq.updateBorders.top.style).toBe('SOLID');
    expect(borderReq.updateBorders.top.width).toBe(1);
    expect(borderReq.updateBorders.top.color.red).toBeCloseTo(148 / 255, 2);
    expect(borderReq.updateBorders.top.color.green).toBeCloseTo(163 / 255, 2);
    expect(borderReq.updateBorders.top.color.blue).toBeCloseTo(184 / 255, 2);

    for (const call of valueBatchCalls) {
      expect(call.requestBody.valueInputOption).toBe('USER_ENTERED');
    }

    Object.entries(prevEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  });

  it('3. Sheet Doanh thu TỔNG CỘNG uses =SUM formulas (not static numbers) in both Excel and Sheets', async () => {
    const datasets = makeSampleDatasets();
    const matrices = buildSheetValuesMatrix(datasets);
    const revMat = matrices.find(m => m.sheetName === 'Doanh thu')!;
    const revTotal = revMat.rows[revMat.rows.length - 1];
    expect(revTotal[0]).toBe('TỔNG CỘNG');
    expect(revTotal[5]).toBe('=SUM(F4:F5)');
    expect(revTotal[6]).toBe('=SUM(G4:G5)');

    const svc = Object.create(AdminExportService.prototype) as AdminExportService;
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    const revSheet = wb.getWorksheet('Doanh thu')!;
    const xlTotalRow = revSheet.getRow(6);
    expect((xlTotalRow.getCell(6).value as any)?.formula).toBe('SUM(F4:F5)');
    expect((xlTotalRow.getCell(6).value as any)?.result).toBe(850_000);
    expect((xlTotalRow.getCell(7).value as any)?.formula).toBe('SUM(G4:G5)');
    expect((xlTotalRow.getCell(7).value as any)?.result).toBe(127_500);
  });

  it('4. Sheet Tổng kết value cells are live formulas referencing data sheets & matching data sheet totals', async () => {
    const datasets = makeSampleDatasets();
    const matrices = buildSheetValuesMatrix(datasets);
    const summaryMat = matrices.find(m => m.sheetName === 'Tổng kết')!;

    // Mọi dòng không phải section header đều phải có công thức bắt đầu bằng "="
    const sectionIdxSet = new Set(summaryMat.summaryMeta?.sectionRows ?? []);
    summaryMat.rows.forEach((row, idx) => {
      const sheetRowIndex = idx + 3; // 0-based: rows 0-1 banner, row 2 header
      if (sectionIdxSet.has(sheetRowIndex)) {
        expect(row[1]).toBe('');
      } else {
        expect(typeof row[1]).toBe('string');
        expect(String(row[1]).startsWith('=')).toBe(true);
      }
    });

    const getMatValue = (labelPrefix: string) =>
      summaryMat.rows.find(r => String(r[0]).startsWith(labelPrefix))?.[1];

    expect(getMatValue('Tổng doanh thu (VNĐ)')).toBe("=SUM('Doanh thu'!F4:F5)");
    expect(getMatValue('Tổng phí sàn (VNĐ)')).toBe("=SUM('Doanh thu'!G4:G5)");
    expect(String(getMatValue('Tổng số đơn'))).toMatch(/^=COUNT\('Đơn hàng'!A4:A5\)$/);
    expect(String(getMatValue('Đơn hoàn thành'))).toContain("COUNTIF('Đơn hàng'!J4:J5");

    // Excel workbook: mọi ô Giá trị không phải section đều là formula thật, và cached result khớp tổng sheet dữ liệu
    const svc = Object.create(AdminExportService.prototype) as AdminExportService;
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);

    const xlSummary = wb.getWorksheet('Tổng kết')!;
    const xlRev = wb.getWorksheet('Doanh thu')!;
    const summaryByLabel = new Map<string, any>();
    xlSummary.eachRow((row, rowNumber) => {
      if (rowNumber <= 3) return;
      const label = String(row.getCell(1).value ?? '');
      const val = row.getCell(2).value;
      const isSection = summaryMat.summaryMeta?.sectionRows.includes(rowNumber - 1);
      if (isSection) {
        expect(val ?? '').toBe('');
      } else if (label) {
        expect(val && typeof val === 'object' && 'formula' in val).toBe(true);
        summaryByLabel.set(label, val);
      }
    });

    expect(summaryByLabel.get('Tổng doanh thu (VNĐ)').formula).toBe("SUM('Doanh thu'!F4:F5)");
    expect(summaryByLabel.get('Tổng doanh thu (VNĐ)').result).toBe(
      (xlRev.getRow(6).getCell(6).value as any).result,
    );
    expect(summaryByLabel.get('Tổng phí sàn (VNĐ)').formula).toBe("SUM('Doanh thu'!G4:G5)");
    expect(summaryByLabel.get('Tổng phí sàn (VNĐ)').result).toBe(
      (xlRev.getRow(6).getCell(7).value as any).result,
    );
    expect(summaryByLabel.get('Tổng tiền thợ nhận (VNĐ)').result).toBe(850_000 - 127_500);
    expect(summaryByLabel.get('Tổng số đơn').result).toBe(2);
    expect(summaryByLabel.get('Đơn hoàn thành').result).toBe(1);
    expect(summaryByLabel.get('Tổng khách hàng').result).toBe(1);
    expect(summaryByLabel.get('Tổng thợ').result).toBe(2);
    expect(summaryByLabel.get('Thợ đã duyệt').result).toBe(1);
    expect(summaryByLabel.get('Thợ chờ e-KYC').result).toBe(1);
    expect(summaryByLabel.get('Điểm đánh giá trung bình').result).toBe(5);
    expect(summaryByLabel.get('Số khiếu nại đang mở').result).toBe(1);
    expect(summaryByLabel.get('Số voucher đang kích hoạt').result).toBe(1);
    expect(summaryByLabel.get('Số hợp đồng tháng đang hoạt động').result).toBe(1);
  });
});
