import ExcelJS from 'exceljs';
import {
  AdminExportDatasets,
  AdminExportService,
  EXCEL_SHEET_NAMES,
  buildSheetValuesMatrix,
  computeExportSummary,
} from './admin-export.service';
import { AdminSheetsSyncService } from './admin-sheets-sync.service';

function makeEmptyDatasets(overrides: Partial<AdminExportDatasets> = {}): AdminExportDatasets {
  return {
    jobs: [],
    revenueTransactions: [],
    helpers: [],
    users: [],
    reviews: [],
    services: [],
    ...overrides,
  };
}

function makeDummyModels() {
  const emptyChain = {
    sort: () => ({ lean: async () => [] }),
    lean: async () => [],
  };
  const mockModel = {
    find: () => emptyChain,
    db: { collection: () => null },
  } as any;
  return new AdminExportService(
    mockModel,
    mockModel,
    mockModel,
    mockModel,
    mockModel,
    mockModel,
    mockModel,
    mockModel,
    mockModel,
  );
}

describe('R33 + Mục 12 — Admin export Excel & Google Sheets format and accuracy (A1–A8)', () => {
  it('A1: Giao dịch & computeExportSummary use net revenue (payment - refund - commission on success) while Excel SUMs transactions', async () => {
    const datasets = makeEmptyDatasets({
      revenueTransactions: [
        {
          id: 'tx-paid',
          job_id: 'j1',
          user_name: 'Nguyễn Văn A',
          user_phone: '0332209577',
          type: 'payment',
          description: 'Đơn hoàn thành',
          amount: 500_000,
          platform_fee: 75_000,
          status: 'success',
          created_at: '2026-11-15T10:00:00Z',
        },
        {
          id: 'tx-comm',
          job_id: 'j1',
          user_name: 'Thợ B',
          user_phone: '0365290805',
          type: 'commission',
          description: 'Phí nền tảng',
          amount: 50_000,
          platform_fee: 0,
          status: 'success',
          created_at: '2026-11-15T10:05:00Z',
        },
        {
          id: 'tx-failed',
          job_id: 'j2',
          user_name: 'Lê Văn C',
          user_phone: '0901111222',
          type: 'payment',
          description: 'Giao dịch thất bại',
          amount: 150_000,
          platform_fee: 22_500,
          status: 'failed',
          created_at: '2026-11-17T12:00:00Z',
        },
      ],
    });

    const summary = computeExportSummary(datasets);
    expect(summary.totalRevenue).toBe(450_000);

    const matrices = buildSheetValuesMatrix(datasets);
    const txMat = matrices.find(m => m.sheetName === 'Giao dịch');
    expect(txMat).toBeDefined();
    const totalRow = txMat!.rows[txMat!.rows.length - 1];
    expect(totalRow[0]).toBe('TỔNG CỘNG');
    expect(totalRow[7]).toBe('=SUM(H4:H6)');
    expect(totalRow[8]).toBe('=SUM(I4:I6)');

    const svc = makeDummyModels();
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    const txSheet = wb.getWorksheet('Giao dịch')!;
    const excelTotalRow = txSheet.getRow(7);
    expect(excelTotalRow.getCell(1).value).toBe('TỔNG CỘNG');
    expect((excelTotalRow.getCell(8).value as any)?.formula).toBe('SUM(H4:H6)');
    expect((excelTotalRow.getCell(8).value as any)?.result).toBe(700_000);
  });

  it('A2: Top 10 helper score uses computeHelperScore R41 formula', () => {
    const datasets = makeEmptyDatasets({
      helpers: [
        {
          id: 'h-1',
          full_name: 'Nguyễn Văn Vinh',
          phone: '0901234567',
          rating: 5,
          verification_status: 'approved',
          service_ids: ['svc-cleaning'],
          cancellations_last_7_days: 0,
          completed_jobs: 12,
        },
        {
          id: 'h-2',
          full_name: 'Trần Bình An',
          phone: '0902222333',
          rating: 4,
          verification_status: 'pending',
          service_ids: [],
          cancellations_last_7_days: 0,
          completed_jobs: 20,
        },
      ],
    });

    const summary = computeExportSummary(datasets);
    expect(summary.top10Helpers).toHaveLength(2);
    expect(summary.top10Helpers[0].name).toBe('Trần Bình An');
    expect(summary.top10Helpers[0].completed_jobs).toBe(20);
    // R41: rating 5 (20) + 12 completed jobs (6) + 100% completion (15) + distanceKm=-1 (0) = 41
    const vinh = summary.top10Helpers.find(h => h.name === 'Nguyễn Văn Vinh');
    expect(vinh).toBeDefined();
    expect(vinh!.score).toBe(41);
  });

  it('A5 & A7: Tổng quan has 6 columns, title + timestamp in rows 1-2, header row 3, SUM from row 4', async () => {
    const datasets = makeEmptyDatasets({
      helpers: [
        {
          id: 'h-1',
          full_name: 'Vinh Top 1',
          phone: '0901111111',
          rating: 5,
          verification_status: 'approved',
          service_ids: ['svc-1'],
          cancellations_last_7_days: 0,
          completed_jobs: 15,
        },
      ],
      jobs: [
        {
          id: 'job-1',
          title: 'Dọn dẹp nhà',
          customer_name: 'Khách 1',
          customer_phone: '0332209577',
          helper_name: 'Vinh Top 1',
          service_name: 'Dọn dẹp',
          address: 'Quận 1, TP.HCM',
          total_price: 300_000,
          platform_fee: 45_000,
          status: 'completed',
          payment_status: 'paid',
          requested_tier: 'standard',
          created_at: '2026-11-20T09:30:00Z',
        },
      ],
    });

    const matrices = buildSheetValuesMatrix(datasets);
    const summaryMat = matrices.find(m => m.sheetName === 'Tổng quan')!;
    expect(summaryMat).toBeDefined();
    expect(summaryMat.headers).toHaveLength(6);
    expect(summaryMat.rows.some(r => String(r[1]) === 'Vinh Top 1')).toBe(true);

    const jobMat = matrices.find(m => m.sheetName === 'Đơn hàng')!;
    expect(jobMat.headers[0]).toBe('STT');
    const jobTotalRow = jobMat.rows[jobMat.rows.length - 1];
    expect(jobTotalRow[7]).toBe('=SUM(H4:H4)');
    expect(jobTotalRow[8]).toBe('=SUM(I4:I4)');

    const svc = makeDummyModels();
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);

    const xlSummary = wb.getWorksheet('Tổng quan')!;
    expect(xlSummary.getRow(1).getCell(1).value).toBe('BÁO CÁO TỔNG QUAN HỆ THỐNG GREENHOUSE');
    expect(String(xlSummary.getRow(2).getCell(1).value)).toMatch(
      /^Xuất\/Đồng bộ lúc: \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/,
    );
    expect((xlSummary.views[0] as any)?.ySplit).toBe(3);

    const xlJobs = wb.getWorksheet('Đơn hàng')!;
    expect(xlJobs.getRow(1).getCell(1).value).toBe('Đơn hàng');
    expect(xlJobs.getRow(3).getCell(1).value).toBe('STT');
    expect(xlJobs.getRow(4).getCell(3).value).toBe('Dọn dẹp nhà');
    expect((xlJobs.views[0] as any)?.ySplit).toBe(3);
    expect((xlJobs.getRow(5).getCell(8).value as any)?.formula).toBe('SUM(H4:H4)');
  });

  it('A8: Excel status cells have green/red/yellow fills and neutral values do not get wrong status colors', async () => {
    const datasets = makeEmptyDatasets({
      jobs: [
        { id: 'j-done', title: 'Xong', status: 'completed', payment_status: 'paid' },
        { id: 'j-cancel', title: 'Hủy', status: 'cancelled', payment_status: 'failed' },
        { id: 'j-wait', title: 'Đang làm', status: 'in_progress', payment_status: 'pending' },
      ],
      reviews: [{ id: 'r-none', appeal_status: 'none' }],
    });

    const svc = makeDummyModels();
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);

    const xlJobs = wb.getWorksheet('Đơn hàng')!;
    const getArgb = (sheet: ExcelJS.Worksheet, row: number, col: number) =>
      (sheet.getRow(row).getCell(col).fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb;

    expect(getArgb(xlJobs, 4, 10)).toBe('FFDCFCE7');
    expect(getArgb(xlJobs, 4, 11)).toBe('FFDCFCE7');
    expect(getArgb(xlJobs, 5, 10)).toBe('FFFEE2E2');
    expect(getArgb(xlJobs, 5, 11)).toBe('FFFEE2E2');
    expect(getArgb(xlJobs, 6, 10)).toBe('FFFEF9C3');
    expect(getArgb(xlJobs, 6, 11)).toBe('FFFEF9C3');

    const xlReviews = wb.getWorksheet('Đánh giá')!;
    expect(xlReviews.getRow(3).getCell(10).value).toBe('Kháng nghị');
    expect(['FFDCFCE7', 'FFFEE2E2', 'FFFEF9C3']).not.toContain(getArgb(xlReviews, 4, 10));
  });

  it('A3, A4, A6, A7: Google Sheets sync deletes old banding, adds zebra banding + widths + wrap + freeze 3 + readable 7-month outlier chart', async () => {
    const datasets = makeEmptyDatasets({
      jobs: [
        {
          id: 'j-wrap',
          title: 'Dọn dẹp chung cư dài để kiểm tra wrapText trên Google Sheets',
          address: '123 Nguyễn Văn Linh, Quận 7, TP.HCM',
          total_price: 500_000,
          platform_fee: 75_000,
          status: 'completed',
          payment_status: 'paid',
          created_at: '2026-11-10T10:00:00Z',
        },
      ],
      helpers: [
        {
          id: 'h-top1',
          full_name: 'Thợ Top 1',
          rating: 5,
          verification_status: 'approved',
          service_ids: ['s1'],
          completed_jobs: 25,
        },
      ],
    });
    const summary = computeExportSummary(datasets);
    summary.revenueLast7Months = [
      {
        month: '06/2026',
        sortKey: '2026-06',
        gross: 1_500_000,
        refunds: 0,
        fees: 0,
        net: 1_500_000,
        count: 1,
        growth_ratio: 0,
      },
      {
        month: '07/2026',
        sortKey: '2026-07',
        gross: 2_000_000,
        refunds: 0,
        fees: 0,
        net: 2_000_000,
        count: 1,
        growth_ratio: 0,
      },
      {
        month: '08/2026',
        sortKey: '2026-08',
        gross: 1_800_000,
        refunds: 0,
        fees: 0,
        net: 1_800_000,
        count: 1,
        growth_ratio: 0,
      },
      {
        month: '09/2026',
        sortKey: '2026-09',
        gross: 1_200_000,
        refunds: 0,
        fees: 0,
        net: 1_200_000,
        count: 1,
        growth_ratio: 0,
      },
      {
        month: '10/2026',
        sortKey: '2026-10',
        gross: 2_500_000,
        refunds: 0,
        fees: 0,
        net: 2_500_000,
        count: 1,
        growth_ratio: 0,
      },
      {
        month: '11/2026',
        sortKey: '2026-11',
        gross: 2_200_000,
        refunds: 0,
        fees: 0,
        net: 2_200_000,
        count: 1,
        growth_ratio: 0,
      },
      {
        month: '12/2026',
        sortKey: '2026-12',
        gross: 160_000_000,
        refunds: 0,
        fees: 0,
        net: 160_000_000,
        count: 1,
        growth_ratio: 0,
      },
    ];
    datasets.summary = summary;

    const batchUpdateCalls: any[] = [];
    const valueBatchCalls: any[] = [];
    const fakeSheetsApi = {
      spreadsheets: {
        get: jest.fn().mockResolvedValue({
          data: {
            sheets: EXCEL_SHEET_NAMES.map((title, idx) => ({
              properties: { sheetId: idx + 1, title },
              charts: title === 'Tổng quan' ? [{ chartId: 901 }] : [],
              bandedRanges: [{ bandedRangeId: 700 + idx }],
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

    const sheetsSync = new AdminSheetsSyncService(
      { buildExportDatasets: jest.fn().mockResolvedValue(datasets) } as any,
      {
        findOne: jest.fn().mockReturnValue({ lean: async () => null }),
        findOneAndUpdate: jest.fn().mockReturnValue({ exec: async () => ({}) }),
      } as any,
    );
    const prevEnv = {
      GOOGLE_SHEETS_CLIENT_EMAIL: process.env.GOOGLE_SHEETS_CLIENT_EMAIL,
      GOOGLE_SHEETS_PRIVATE_KEY: process.env.GOOGLE_SHEETS_PRIVATE_KEY,
      GOOGLE_SHEETS_SPREADSHEET_ID: process.env.GOOGLE_SHEETS_SPREADSHEET_ID,
    };
    process.env.GOOGLE_SHEETS_CLIENT_EMAIL = 'test@example.iam.gserviceaccount.com';
    process.env.GOOGLE_SHEETS_PRIVATE_KEY = 'fake-key';
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'fake-sheet-id';
    jest.spyOn(sheetsSync as any, 'createSheetsClient').mockReturnValue(fakeSheetsApi as any);

    const res = await sheetsSync.syncToGoogleSheets();
    expect(res.sheets_synced).toBe(8);

    const summaryFmtCall = batchUpdateCalls.find(c =>
      c.requestBody.requests.some((r: any) => r.updateSheetProperties?.properties?.sheetId === 1),
    );
    const reqs1: any[] = summaryFmtCall.requestBody.requests;
    expect(reqs1.some(r => r.deleteBanding?.bandedRangeId === 700)).toBe(true);

    const revChartReq = reqs1.find(
      r => r.addChart?.chart?.spec?.title === 'Doanh thu ròng 7 tháng gần nhất (₫)',
    );
    expect(revChartReq).toBeDefined();
    expect(revChartReq.addChart.chart.position.overlayPosition.anchorCell.rowIndex).toBe(3);
    const leftAxis = revChartReq.addChart.chart.spec.basicChart.axis.find(
      (a: any) => a.position === 'LEFT_AXIS',
    );
    expect(leftAxis.viewWindowOptions?.viewWindowMax).toBeLessThan(20_000_000);
    expect(revChartReq.addChart.chart.spec.basicChart.series[0].dataLabel?.type).toBe('DATA');

    const pieChartReq = reqs1.find(r => r.addChart?.chart?.spec?.pieChart);
    expect(pieChartReq.addChart.chart.position.overlayPosition.anchorCell.rowIndex).toBe(21);

    // Check Đơn hàng wrapStrategy WRAP on wrapText columns and zebra banding
    const orderFmtCall = batchUpdateCalls.find(c =>
      c.requestBody.requests.some((r: any) => r.updateSheetProperties?.properties?.sheetId === 3),
    );
    const reqsOrder: any[] = orderFmtCall.requestBody.requests;
    expect(reqsOrder.some(r => r.addBanding)).toBe(true);
    expect(
      reqsOrder.some(r => r.repeatCell?.cell?.userEnteredFormat?.wrapStrategy === 'WRAP'),
    ).toBe(true);

    Object.entries(prevEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  });
});
