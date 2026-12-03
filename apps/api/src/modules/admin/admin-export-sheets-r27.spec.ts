import * as fs from 'node:fs';
import * as path from 'node:path';
import { ServiceUnavailableException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  AdminExportService,
  EXCEL_SHEET_NAMES,
  buildSheetValuesMatrix,
  mapStatusToVi,
} from './admin-export.service';
import { AdminSheetsSyncService } from './admin-sheets-sync.service';

describe('R27 — Admin Export (Tổng kết + Formatting + SUM + Google Sheets Sync)', () => {
  const sampleDatasets: any = {
    jobs: [
      {
        id: '6b0000000000000000000001',
        title: 'Sửa ống nước bếp',
        customer_name: 'Chị Lan',
        helper_name: 'Anh Minh',
        service_name: 'Sửa ống nước',
        address: '123 Lê Lợi, Q1',
        total_price: 600000,
        platform_fee: 90000,
        status: 'completed',
        payment_status: 'paid',
        created_at: new Date('2026-11-15T03:00:00.000Z'),
      },
      {
        id: '6b0000000000000000000002',
        title: 'Chuyển nhà Q7',
        customer_name: 'Anh Nam',
        helper_name: 'Chưa gán',
        service_name: 'Chuyển nhà',
        address: '45 Nguyễn Thị Thập, Q7',
        total_price: 900000,
        platform_fee: 135000,
        status: 'receiving_quotes',
        payment_status: 'unpaid',
        created_at: new Date('2026-11-20T05:30:00.000Z'),
      },
    ],
    revenueTransactions: [
      {
        id: '6b0000000000000000000011',
        user_name: 'Chị Lan',
        type: 'payment',
        description: 'Thanh toán đơn 1',
        amount: 600000,
        platform_fee: 90000,
        status: 'completed',
        payment_status: 'paid',
        created_at: new Date('2026-11-15T04:00:00.000Z'),
      },
    ],
    helpers: [
      {
        id: '6b0000000000000000000021',
        full_name: 'Anh Minh',
        phone: '0901000001',
        status: 'online',
        verification_status: 'approved',
        rating: 4.8,
        score: 88,
        completed_jobs: 12,
        balance: 510000,
        created_at: new Date('2026-10-01T00:00:00.000Z'),
      },
      {
        id: '6b0000000000000000000022',
        full_name: 'Anh Hùng',
        phone: '0901000002',
        status: 'offline',
        verification_status: 'pending',
        rating: 0,
        score: 50,
        completed_jobs: 0,
        balance: 0,
        created_at: new Date('2026-11-01T00:00:00.000Z'),
      },
    ],
    customers: [
      {
        id: '6b0000000000000000000031',
        full_name: 'Chị Lan',
        phone: '0902000001',
        email: 'lan@test.vn',
        status: 'active',
        is_verified: 'Đã xác minh',
        total_jobs: 1,
        total_spent: 600000,
        created_at: new Date('2026-10-05T00:00:00.000Z'),
      },
    ],
    disputes: [
      {
        id: '6b0000000000000000000041',
        job_id: '6b0000000000000000000001',
        job_title: 'Đơn test',
        customer_name: 'Chị Lan',
        helper_name: 'Anh Minh',
        reason: 'Trễ giờ',
        amount: 200000,
        status: 'open',
        resolution_action: '',
        created_at: new Date('2026-11-21T02:00:00.000Z'),
      },
    ],
    monthlyContracts: [
      {
        id: '6b0000000000000000000051',
        title: 'HĐ dọn dẹp',
        customer_name: 'Chị Lan',
        helper_name: 'Anh Minh',
        monthly_salary: 4000000,
        platform_fee_percent: 15,
        schedule: '08:00–10:00',
        status: 'active',
        start_date: new Date('2026-11-01T00:00:00.000Z'),
        created_at: new Date('2026-11-01T00:00:00.000Z'),
      },
    ],
    vouchers: [
      {
        code: 'GIAM50K',
        description: 'Giảm 50k',
        discount_type: 'Số tiền cố định (VNĐ)',
        discount_value: 50000,
        min_order_amount: 100000,
        used_count: 3,
        total_usage_limit: 100,
        valid_from: new Date('2026-11-01T00:00:00.000Z'),
        valid_to: new Date('2026-12-31T00:00:00.000Z'),
        is_active: 'Đang kích hoạt',
        created_at: new Date('2026-11-01T00:00:00.000Z'),
      },
    ],
    claims: [
      {
        id: '6b0000000000000000000061',
        job_id: '6b0000000000000000000001',
        job_title: 'Sửa ống nước bếp',
        customer_name: 'Chị Lan',
        description: 'Hỏng van',
        requested_amount: 150000,
        approved_amount: 100000,
        status: 'pending',
        created_at: new Date('2026-11-22T00:00:00.000Z'),
      },
    ],
    sosRequests: [
      {
        id: '6b0000000000000000000071',
        job_id: '6b0000000000000000000001',
        job_title: 'Sửa ống nước bếp',
        customer_name: 'Chị Lan',
        original_helper: 'Anh Minh',
        replacement_helper: '',
        reason: 'Xe hỏng',
        status: 'awaiting_customer',
        admin_attention: 'Không',
        created_at: new Date('2026-11-23T00:00:00.000Z'),
      },
    ],
    reviews: [
      {
        id: '6b0000000000000000000081',
        job_id: '6b0000000000000000000001',
        customer_name: 'Chị Lan',
        helper_name: 'Anh Minh',
        rating: 5,
        comment: 'Làm rất tốt',
        helper_reply: 'Cảm ơn chị',
        appeal_status: 'none',
        is_hidden: 'Hiển thị',
        created_at: new Date('2026-11-16T00:00:00.000Z'),
      },
    ],
  };

  it('builds 11 sheets with Tổng kết first, STT column, autoFilter, Date cells, Vietnamese statuses, and SUM formulas', async () => {
    const svc = Object.create(AdminExportService.prototype) as AdminExportService;
    const buf = await svc.buildWorkbookBuffer(sampleDatasets);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);

    const names = wb.worksheets.map(s => s.name);
    expect(names).toHaveLength(11);
    expect(names[0]).toBe('Tổng kết');
    expect(names).toEqual([...EXCEL_SHEET_NAMES]);

    // Check Tổng kết summary formulas + cached results
    const summarySheet = wb.getWorksheet('Tổng kết')!;
    const summaryPairs = new Map<string, any>();
    summarySheet.eachRow((row, rowNum) => {
      if (rowNum <= 3) return;
      const k = String(row.getCell(1).value ?? '');
      const v = row.getCell(2).value as any;
      if (k && v && typeof v === 'object' && 'formula' in v) {
        summaryPairs.set(k, v.result);
      } else if (k) {
        summaryPairs.set(k, v);
      }
    });
    expect(summaryPairs.get('Tổng số đơn')).toBe(2);
    expect(summaryPairs.get('Đơn hoàn thành')).toBe(1);
    expect(summaryPairs.get('Tổng doanh thu (VNĐ)')).toBe(600000);
    expect(summaryPairs.get('Tổng phí sàn (VNĐ)')).toBe(90000);
    expect(summaryPairs.get('Tổng tiền thợ nhận (VNĐ)')).toBe(510000);
    expect(summaryPairs.get('Thợ đã duyệt')).toBe(1);
    expect(summaryPairs.get('Thợ chờ e-KYC')).toBe(1);
    expect([...summaryPairs.keys()].some(k => k.includes('Anh Minh'))).toBe(true);
    expect([...summaryPairs.keys()].some(k => k.includes('11/2026'))).toBe(true);

    // Check Đơn hàng formatting: STT col, autoFilter, Vietnamese status, real Date, SUM formula (R33: banner rows 1-2, header row 3, data row 4+)
    const jobsSheet = wb.getWorksheet('Đơn hàng')!;
    expect(jobsSheet.autoFilter).toBeTruthy();
    expect(jobsSheet.getRow(3).getCell(1).value).toBe('STT');
    expect(jobsSheet.getRow(4).getCell(1).value).toBe(1);
    expect(jobsSheet.getRow(4).getCell(10).value).toBe('Hoàn thành');
    expect(jobsSheet.getRow(4).getCell(11).value).toBe('Đã thanh toán');
    expect(jobsSheet.getRow(5).getCell(10).value).toBe('Đang nhận thợ');
    expect(jobsSheet.getRow(4).getCell(12).value).toBeInstanceOf(Date);
    expect(jobsSheet.getRow(4).getCell(12).numFmt).toBe('dd/mm/yyyy hh:mm');

    const totalRow = jobsSheet.getRow(6);
    expect(totalRow.getCell(1).value).toBe('TỔNG CỘNG');
    expect((totalRow.getCell(8).value as any)?.formula).toMatch(/^SUM\(/);
    expect((totalRow.getCell(9).value as any)?.formula).toMatch(/^SUM\(/);

    // Check SOS & Đánh giá sheets have autoFilter and NO TỔNG CỘNG row (no currency cols)
    const sosSheet = wb.getWorksheet('SOS Backup')!;
    expect(sosSheet.autoFilter).toBeTruthy();
    expect(sosSheet.rowCount).toBe(4);
  });

  it('maps all known statuses to Vietnamese and preserves unknown codes', () => {
    expect(mapStatusToVi('job', 'receiving_quotes')).toBe('Đang nhận thợ');
    expect(mapStatusToVi('job', 'completed')).toBe('Hoàn thành');
    expect(mapStatusToVi('payment', 'paid')).toBe('Đã thanh toán');
    expect(mapStatusToVi('payment', 'unpaid')).toBe('Chưa thanh toán');
    expect(mapStatusToVi('payment', 'success')).toBe('Thành công');
    expect(mapStatusToVi('tx_type', 'adjustment')).toBe('Điều chỉnh');
    expect(mapStatusToVi('dispute', 'open')).toBe('Đang mở');
    expect(mapStatusToVi('kyc', 'approved')).toBe('Đã duyệt');
    expect(mapStatusToVi('kyc', 'pending')).toBe('Chờ duyệt');
    expect(mapStatusToVi('job', 'custom_future_state')).toBe('custom_future_state');
  });

  it('Top 5 helpers displays phone or "Thợ chưa đặt tên" instead of raw ID when name missing', () => {
    const ds = {
      ...sampleDatasets,
      helpers: [
        { id: '6ae947af0000000000000001', full_name: '', phone: '', completed_jobs: 10, score: 80 },
        { id: '6ae947af0000000000000002', full_name: '', phone: '0909888777', completed_jobs: 8, score: 75 },
      ],
    };
    const matrices = buildSheetValuesMatrix(ds);
    const summaryRows = matrices[0].rows.map(r => String(r[0]));
    expect(summaryRows.some(r => r.includes('6ae947af'))).toBe(false);
    expect(summaryRows.some(r => r.includes('Thợ chưa đặt tên'))).toBe(true);
    expect(summaryRows.some(r => r.includes('0909888777'))).toBe(true);
  });

  it('builds Google Sheets value matrices matching all 11 tabs including headers and SUM formula row', () => {
    const matrices = buildSheetValuesMatrix(sampleDatasets);
    expect(matrices).toHaveLength(11);
    expect(matrices[0].sheetName).toBe('Tổng kết');
    const jobsMat = matrices.find(m => m.sheetName === 'Đơn hàng')!;
    expect(jobsMat.headers[0]).toBe('STT');
    expect(jobsMat.rows).toHaveLength(3); // 2 data rows + 1 TỔNG CỘNG row
    expect(jobsMat.rows[0][0]).toBe(1);
    expect(jobsMat.rows[0][9]).toBe('Hoàn thành');
    expect(jobsMat.rows[2][0]).toBe('TỔNG CỘNG');
    expect(String(jobsMat.rows[2][7])).toMatch(/^=SUM\(/);
  });

  it('AdminSheetsSyncService throws 503 when Google env missing, and creates/clears/updates/formats tabs and draws 3 charts with mocked googleapis', async () => {
    const prevEnv = {
      GOOGLE_SHEETS_CLIENT_EMAIL: process.env.GOOGLE_SHEETS_CLIENT_EMAIL,
      GOOGLE_SHEETS_PRIVATE_KEY: process.env.GOOGLE_SHEETS_PRIVATE_KEY,
      GOOGLE_SHEETS_SPREADSHEET_ID: process.env.GOOGLE_SHEETS_SPREADSHEET_ID,
    };
    delete process.env.GOOGLE_SHEETS_CLIENT_EMAIL;
    delete process.env.GOOGLE_SHEETS_PRIVATE_KEY;
    delete process.env.GOOGLE_SHEETS_SPREADSHEET_ID;

    const exportSvcMock = {
      buildExportDatasets: jest.fn().mockResolvedValue(sampleDatasets),
    } as any;
    const syncStateModelMock = {
      findOne: jest
        .fn()
        .mockReturnValue({
          lean: jest.fn().mockReturnThis(),
          exec: jest.fn().mockResolvedValue(null),
        }),
      findOneAndUpdate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
    } as any;

    const syncSvc = new AdminSheetsSyncService(exportSvcMock, syncStateModelMock);
    await expect(syncSvc.syncToGoogleSheets()).rejects.toThrow(ServiceUnavailableException);
    await expect(syncSvc.syncToGoogleSheets()).rejects.toThrow(
      'Chưa cấu hình Google Sheets — làm theo 5 bước trong apps/api/.env.example',
    );

    process.env.GOOGLE_SHEETS_CLIENT_EMAIL = 'test@proj.iam.gserviceaccount.com';
    process.env.GOOGLE_SHEETS_PRIVATE_KEY =
      '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----';
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'sheet-id-123';

    const sheetsMeta = EXCEL_SHEET_NAMES.map((title, idx) => ({
      properties: { sheetId: idx === 1 ? 101 : 200 + idx, title },
      ...(idx === 0 ? { charts: [{ chartId: 999 }] } : {}),
    }));
    const getFn = jest
      .fn()
      .mockResolvedValueOnce({
        data: { sheets: [{ properties: { sheetId: 101, title: 'Đơn hàng' } }] },
      })
      .mockResolvedValue({ data: { sheets: sheetsMeta } });
    const batchUpdateFn = jest.fn().mockResolvedValue({});
    const clearFn = jest.fn().mockResolvedValue({});
    const valuesBatchUpdateFn = jest.fn().mockResolvedValue({});

    jest.spyOn(syncSvc as any, 'createSheetsClient').mockReturnValue({
      spreadsheets: {
        get: getFn,
        batchUpdate: batchUpdateFn,
        values: {
          clear: clearFn,
          batchUpdate: valuesBatchUpdateFn,
        },
      },
    });

    const result = await syncSvc.syncToGoogleSheets();
    expect(result.sheets_synced).toBe(11);
    expect(result.spreadsheet_url).toBe('https://docs.google.com/spreadsheets/d/sheet-id-123');
    expect(clearFn).toHaveBeenCalledTimes(11);
    expect(valuesBatchUpdateFn).toHaveBeenCalledTimes(11);

    // Collect all spreadsheets.batchUpdate requests
    const allBatchRequests = batchUpdateFn.mock.calls.flatMap(
      c => c[0]?.requestBody?.requests ?? [],
    );
    expect(allBatchRequests.filter((r: any) => r.addSheet)).toHaveLength(10);
    expect(allBatchRequests.filter((r: any) => r.updateBorders).length).toBeGreaterThanOrEqual(11);
    expect(
      allBatchRequests.filter(
        (r: any) => r.updateSheetProperties?.properties?.gridProperties?.frozenRowCount === 3,
      ).length,
    ).toBeGreaterThanOrEqual(11);
    expect(
      allBatchRequests.some(
        (r: any) => r.repeatCell?.cell?.userEnteredFormat?.textFormat?.bold === true,
      ),
    ).toBe(true);
    expect(
      allBatchRequests.some(
        (r: any) => r.repeatCell?.cell?.userEnteredFormat?.numberFormat?.pattern === '#,##0',
      ),
    ).toBe(true);
    expect(
      allBatchRequests.some(
        (r: any) =>
          r.repeatCell?.cell?.userEnteredFormat?.numberFormat?.pattern === 'dd/mm/yyyy hh:mm',
      ),
    ).toBe(true);
    // Deletes old chart (999) on Tổng kết and adds 3 new charts (revenue 6m, job status pie, top 5 helpers)
    expect(
      allBatchRequests.some((r: any) => r.deleteEmbeddedObject?.objectId === 999),
    ).toBe(true);
    const addedCharts = allBatchRequests.filter((r: any) => r.addChart);
    expect(addedCharts).toHaveLength(3);
    expect(addedCharts.some((c: any) => c.addChart?.chart?.spec?.pieChart)).toBe(true);
    expect(
      addedCharts.filter((c: any) => c.addChart?.chart?.spec?.basicChart?.chartType === 'COLUMN'),
    ).toHaveLength(2);

    Object.entries(prevEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  });

  it('R28 sanity: r26-fix-service-pricing script targets use hour for plumber, moving_help, and handyman', () => {
    const scriptSrc = fs.readFileSync(
      path.resolve(__dirname, '../../scripts/r26-fix-service-pricing.ts'),
      'utf8',
    );
    expect(scriptSrc).toMatch(
      /slug:\s*'plumber',\s*base_price:\s*300000,\s*pricing_unit:\s*'hour'/,
    );
    expect(scriptSrc).not.toMatch(/slug:\s*'plumber'[^}]*checkOnly:\s*true/);
    expect(scriptSrc).toMatch(
      /slug:\s*'moving_help',\s*base_price:\s*300000,\s*pricing_unit:\s*'hour'/,
    );
    expect(scriptSrc).toMatch(
      /slug:\s*'handyman',\s*base_price:\s*200000,\s*pricing_unit:\s*'hour'/,
    );
  });
});
