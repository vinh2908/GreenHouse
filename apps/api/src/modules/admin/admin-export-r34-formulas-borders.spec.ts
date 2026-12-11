import ExcelJS from 'exceljs';
import {
  AdminExportDatasets,
  AdminExportService,
  EXCEL_SHEET_NAMES,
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
        customer_phone: '0332209577',
        helper_name: 'Thợ 1',
        service_name: 'Dọn dẹp',
        address: 'Đà Nẵng',
        total_price: 600_000,
        platform_fee: 90_000,
        status: 'completed',
        payment_status: 'paid',
        requested_tier: 'standard',
        created_at: new Date('2026-11-15T09:00:00Z'),
      },
      {
        id: 'j2',
        title: 'Sửa điện',
        customer_name: 'Khách B',
        customer_phone: '0901112222',
        helper_name: 'Chưa gán',
        service_name: 'Sửa điện',
        address: 'Đà Nẵng',
        total_price: 400_000,
        platform_fee: 60_000,
        status: 'open',
        payment_status: 'unpaid',
        requested_tier: 'plus',
        created_at: new Date('2026-11-20T10:00:00Z'),
      },
    ],
    revenueTransactions: [
      {
        id: 'tx1',
        job_id: 'j1',
        user_name: 'Khách A',
        user_phone: '0332209577',
        type: 'payment',
        description: 'Thanh toán đơn 1',
        amount: 600_000,
        platform_fee: 90_000,
        status: 'success',
        created_at: new Date('2026-11-15T09:30:00Z'),
      },
      {
        id: 'tx2',
        job_id: 'j2',
        user_name: 'Khách B',
        user_phone: '0901112222',
        type: 'payment',
        description: 'Thanh toán đơn 2',
        amount: 250_000,
        platform_fee: 37_500,
        status: 'pending',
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
        completion_ratio: 1,
        balance: 510_000,
        created_at: new Date('2026-10-01T00:00:00Z'),
      },
    ],
    users: [
      {
        id: 'c1',
        full_name: 'Khách A',
        phone: '0332209577',
        email: 'a@test.vn',
        roles: ['customer'],
        roles_label: 'Khách hàng',
        status: 'active',
        is_verified: 'Đã xác minh',
        total_jobs: 2,
        completed_jobs: 1,
        total_spent: 600_000,
        created_at: new Date('2026-10-05T00:00:00Z'),
      },
    ],
    reviews: [
      {
        id: 'r1',
        job_id: 'j1',
        customer_name: 'Khách A',
        helper_name: 'Thợ 1',
        rating: 5,
        comment: 'Rất sạch sẽ',
        tags_label: 'Cẩn thận',
        helper_reply: '',
        appeal_status: 'none',
        is_hidden: 'Hiển thị',
        created_at: new Date('2026-11-16T09:00:00Z'),
      },
    ],
    services: [
      {
        id: 'svc1',
        name: 'Dọn dẹp',
        category_name: 'Dọn dẹp',
        pricing_model_label: 'Theo giờ / Báo giá',
        base_price: 75_000,
        platform_fee_ratio: 0.15,
        status_label: 'Đang hoạt động',
        total_jobs: 1,
        completed_jobs: 1,
        completed_value: 600_000,
      },
    ],
  };
}

describe('R34 + Mục 12 — Export borders (#94A3B8) and live formulas in Tổng quan & Giao dịch', () => {
  it('1. Excel uses #94A3B8 thin borders on cells and preserves TOTAL_TOP_BORDER (#334155 medium top)', async () => {
    const svc = Object.create(AdminExportService.prototype) as AdminExportService;
    const buffer = await svc.buildWorkbookBuffer(makeSampleDatasets());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);

    const summarySheet = wb.getWorksheet('Tổng quan')!;
    const dataCellBorder = summarySheet.getRow(5).getCell(1).border;
    expect(dataCellBorder?.top?.style).toBe('thin');
    expect(dataCellBorder?.top?.color?.argb).toBe('FF94A3B8');
    expect(dataCellBorder?.left?.color?.argb).toBe('FF94A3B8');
    expect(dataCellBorder?.bottom?.color?.argb).toBe('FF94A3B8');
    expect(dataCellBorder?.right?.color?.argb).toBe('FF94A3B8');

    const txSheet = wb.getWorksheet('Giao dịch')!;
    expect(txSheet.getRow(4).getCell(2).border?.top?.color?.argb).toBe('FF94A3B8');
    // Row 6 = TỔNG CỘNG (3 header/banner + 2 data rows)
    const totalBorder = txSheet.getRow(6).getCell(8).border;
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
            sheets: EXCEL_SHEET_NAMES.map((title, idx) => ({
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

  it('3. Sheet Giao dịch TỔNG CỘNG uses =SUM formulas in both Excel and Sheets', async () => {
    const datasets = makeSampleDatasets();
    const matrices = buildSheetValuesMatrix(datasets);
    const txMat = matrices.find(m => m.sheetName === 'Giao dịch')!;
    const txTotal = txMat.rows[txMat.rows.length - 1];
    expect(txTotal[0]).toBe('TỔNG CỘNG');
    expect(txTotal[7]).toBe('=SUM(H4:H5)');
    expect(txTotal[8]).toBe('=SUM(I4:I5)');

    const svc = Object.create(AdminExportService.prototype) as AdminExportService;
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    const txSheet = wb.getWorksheet('Giao dịch')!;
    const xlTotalRow = txSheet.getRow(6);
    expect((xlTotalRow.getCell(8).value as any)?.formula).toBe('SUM(H4:H5)');
    expect((xlTotalRow.getCell(8).value as any)?.result).toBe(850_000);
    expect((xlTotalRow.getCell(9).value as any)?.formula).toBe('SUM(I4:I5)');
    expect((xlTotalRow.getCell(9).value as any)?.result).toBe(127_500);
  });

  it('4. Sheet Tổng quan KPI cells use live formulas referencing data sheets', async () => {
    const datasets = makeSampleDatasets();
    const matrices = buildSheetValuesMatrix(datasets);
    const summaryMat = matrices.find(m => m.sheetName === 'Tổng quan')!;

    const getMatValue = (labelPrefix: string) =>
      summaryMat.rows.find(r => String(r[0]).startsWith(labelPrefix))?.[1];

    expect(String(getMatValue('Tổng số đơn hàng'))).toMatch(/^=COUNT\('Đơn hàng'!A4:A5\)$/);
    expect(String(getMatValue('Đơn hoàn thành'))).toContain("COUNTIF('Đơn hàng'!J4:J5");

    const svc = Object.create(AdminExportService.prototype) as AdminExportService;
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);

    const xlSummary = wb.getWorksheet('Tổng quan')!;
    let foundFormula = false;
    xlSummary.eachRow((row, rowNumber) => {
      if (rowNumber <= 3) return;
      const label = String(row.getCell(1).value ?? '');
      const val = row.getCell(2).value;
      if (label === 'Đơn hoàn thành') {
        expect(val && typeof val === 'object' && 'formula' in val).toBe(true);
        foundFormula = true;
      }
    });
    expect(foundFormula).toBe(true);
  });
});
