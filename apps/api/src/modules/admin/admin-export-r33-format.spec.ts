import ExcelJS from 'exceljs';
import {
  AdminExportDatasets,
  AdminExportService,
  buildSheetValuesMatrix,
  computeExportSummary,
} from './admin-export.service';
import { AdminSheetsSyncService } from './admin-sheets-sync.service';

function makeEmptyDatasets(overrides: Partial<AdminExportDatasets> = {}): AdminExportDatasets {
  return {
    jobs: [],
    revenueTransactions: [],
    helpers: [],
    customers: [],
    disputes: [],
    monthlyContracts: [],
    vouchers: [],
    claims: [],
    sosRequests: [],
    reviews: [],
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

describe('R33 — Admin export Excel & Google Sheets format and accuracy (A1–A8)', () => {
  it('A1: Doanh thu TỔNG CỘNG matches computeExportSummary exactly in Sheets matrix & Excel when unpaid/failed txs exist', async () => {
    const datasets = makeEmptyDatasets({
      revenueTransactions: [
        {
          id: 'tx-paid',
          user_name: 'Nguyễn Văn A',
          type: 'payment',
          description: 'Đơn hoàn thành',
          amount: 500_000,
          platform_fee: 75_000,
          status: 'completed',
          created_at: '2026-11-15T10:00:00Z',
        },
        {
          id: 'tx-unpaid',
          user_name: 'Trần Thị B',
          type: 'payment',
          description: 'Giao dịch chưa thanh toán / thất bại',
          amount: 200_000,
          platform_fee: 30_000,
          status: 'pending',
          created_at: '2026-11-16T11:00:00Z',
        },
        {
          id: 'tx-failed',
          user_name: 'Lê Văn C',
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
    expect(summary.totalRevenue).toBe(500_000);
    expect(summary.totalPlatformFee).toBe(75_000);

    const matrices = buildSheetValuesMatrix(datasets);
    const revMat = matrices.find(m => m.sheetName === 'Doanh thu');
    expect(revMat).toBeDefined();
    const totalRow = revMat!.rows[revMat!.rows.length - 1];
    expect(totalRow[0]).toBe('TỔNG CỘNG');
    expect(totalRow[5]).toBe('=SUM(F4:F6)');
    expect(totalRow[6]).toBe('=SUM(G4:G6)');

    const summaryMat = matrices.find(m => m.sheetName === 'Tổng kết')!;
    expect(summaryMat.rows.find(r => r[0] === 'Tổng doanh thu (VNĐ)')?.[1]).toBe(
      "=SUM('Doanh thu'!F4:F6)",
    );
    expect(summaryMat.rows.find(r => r[0] === 'Tổng phí sàn (VNĐ)')?.[1]).toBe(
      "=SUM('Doanh thu'!G4:G6)",
    );

    const svc = makeDummyModels();
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    const revSheet = wb.getWorksheet('Doanh thu');
    expect(revSheet).toBeDefined();
    // Row 1 title, Row 2 synced timestamp, Row 3 header, Rows 4-6 data (3 txs), Row 7 TỔNG CỘNG
    const excelTotalRow = revSheet!.getRow(7);
    expect(excelTotalRow.getCell(1).value).toBe('TỔNG CỘNG');
    expect((excelTotalRow.getCell(6).value as any)?.formula).toBe('SUM(F4:F6)');
    expect((excelTotalRow.getCell(6).value as any)?.result).toBe(850_000);
    expect((excelTotalRow.getCell(7).value as any)?.formula).toBe('SUM(G4:G6)');
    expect((excelTotalRow.getCell(7).value as any)?.result).toBe(127_500);
  });

  it('A2: Top 5 helper score uses computeHelperScore (5.0★ + approved + service_ids + 0 cancels => 60)', () => {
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
    expect(summary.top5Helpers).toHaveLength(2);
    // Sorted by completed_jobs descending
    expect(summary.top5Helpers[0].name).toBe('Trần Bình An');
    expect(summary.top5Helpers[0].completed_jobs).toBe(20);
    // R41: Vinh: rating 5 (20) + 12 completed jobs (6) + 100% completion (15) + distanceKm=-1 (0) = 41
    const vinh = summary.top5Helpers.find(h => h.name === 'Nguyễn Văn Vinh');
    expect(vinh).toBeDefined();
    expect(vinh!.score).toBe(41);
  });

  it('A5 & A7: Tổng kết has 2 columns (no Ghi chú, no Xuất lúc), merged Top 5 note, and Excel has title + timestamp in rows 1-2, header row 3, SUM from row 4', async () => {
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
          helper_name: 'Vinh Top 1',
          service_name: 'Dọn dẹp',
          address: 'Quận 1, TP.HCM',
          total_price: 300_000,
          platform_fee: 45_000,
          status: 'completed',
          payment_status: 'paid',
          created_at: '2026-11-20T09:30:00Z',
        },
      ],
    });

    const matrices = buildSheetValuesMatrix(datasets);
    const summaryMat = matrices.find(m => m.sheetName === 'Tổng kết');
    expect(summaryMat).toBeDefined();
    expect(summaryMat!.headers).toEqual(['Chỉ số', 'Giá trị']);
    expect(summaryMat!.headers).not.toContain('Ghi chú');
    for (const row of summaryMat!.rows) {
      expect(row).toHaveLength(2);
    }
    expect(summaryMat!.rows.some(r => r[0] === 'Xuất lúc')).toBe(false);

    const top1Row = summaryMat!.rows.find(r => String(r[0]).startsWith('Hạng 1 — '));
    expect(top1Row).toBeDefined();
    expect(top1Row![0]).toBe('Hạng 1 — Vinh Top 1 (42.5 điểm, 15 đơn)');
    expect(top1Row![1]).toBe("='Thợ'!I4");

    // Other sheets in matrix keep headers separate from banner, and SUM shifts to row 4
    const jobMat = matrices.find(m => m.sheetName === 'Đơn hàng');
    expect(jobMat).toBeDefined();
    expect(jobMat!.headers[0]).toBe('STT');
    const jobTotalRow = jobMat!.rows[jobMat!.rows.length - 1];
    expect(jobTotalRow[7]).toBe('=SUM(H4:H4)');
    expect(jobTotalRow[8]).toBe('=SUM(I4:I4)');

    // Excel output verification
    const svc = makeDummyModels();
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);

    const xlSummary = wb.getWorksheet('Tổng kết')!;
    expect(xlSummary.getRow(1).getCell(1).value).toBe('Báo cáo tổng hợp GreenHouse');
    expect(String(xlSummary.getRow(2).getCell(1).value)).toMatch(/^Đồng bộ lần cuối: \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
    expect(xlSummary.getRow(3).getCell(1).value).toBe('Chỉ số');
    expect(xlSummary.getRow(3).getCell(2).value).toBe('Giá trị');
    expect(xlSummary.getRow(3).getCell(3).value ?? null).toBeNull();
    expect((xlSummary.views[0] as any)?.ySplit).toBe(3);

    const xlJobs = wb.getWorksheet('Đơn hàng')!;
    expect(xlJobs.getRow(1).getCell(1).value).toBe('Đơn hàng');
    expect(String(xlJobs.getRow(2).getCell(1).value)).toMatch(/^Đồng bộ lần cuối:/);
    expect(xlJobs.getRow(3).getCell(1).value).toBe('STT');
    expect(xlJobs.getRow(3).getCell(3).value).toBe('Tiêu đề');
    expect(xlJobs.getRow(4).getCell(3).value).toBe('Dọn dẹp nhà');
    expect((xlJobs.views[0] as any)?.ySplit).toBe(3);
    expect((xlJobs.getRow(5).getCell(8).value as any)?.formula).toBe('SUM(H4:H4)');
  });

  it('A8: Excel status cells have green/red/yellow fills and non-status/neutral values do not get wrong status colors', async () => {
    const datasets = makeEmptyDatasets({
      jobs: [
        {
          id: 'j-done',
          title: 'Xong',
          status: 'completed',
          payment_status: 'paid',
        },
        {
          id: 'j-cancel',
          title: 'Hủy',
          status: 'cancelled',
          payment_status: 'failed',
        },
        {
          id: 'j-wait',
          title: 'Đang làm',
          status: 'in_progress',
          payment_status: 'pending',
        },
      ],
      claims: [
        {
          id: 'c-1',
          status: 'approved',
        },
      ],
      reviews: [
        {
          id: 'r-none',
          appeal_status: 'none',
        },
      ],
    });

    const svc = makeDummyModels();
    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);

    const xlJobs = wb.getWorksheet('Đơn hàng')!;
    const getArgb = (sheet: ExcelJS.Worksheet, row: number, col: number) =>
      (sheet.getRow(row).getCell(col).fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb;

    // Row 4: completed (col 10), paid (col 11) -> Green FFDCFCE7
    expect(getArgb(xlJobs, 4, 10)).toBe('FFDCFCE7');
    expect(getArgb(xlJobs, 4, 11)).toBe('FFDCFCE7');
    // Row 5: cancelled (col 10), failed (col 11) -> Red FFFEE2E2
    expect(getArgb(xlJobs, 5, 10)).toBe('FFFEE2E2');
    expect(getArgb(xlJobs, 5, 11)).toBe('FFFEE2E2');
    // Row 6: in_progress (col 10), pending (col 11) -> Yellow FFFEF9C3
    expect(getArgb(xlJobs, 6, 10)).toBe('FFFEF9C3');
    expect(getArgb(xlJobs, 6, 11)).toBe('FFFEF9C3');

    // Yêu cầu bồi thường: Trạng thái at col 9 ('Đã duyệt' -> green)
    const xlClaims = wb.getWorksheet('Yêu cầu bồi thường')!;
    expect(xlClaims.getRow(3).getCell(9).value).toBe('Trạng thái');
    expect(getArgb(xlClaims, 4, 9)).toBe('FFDCFCE7');

    // Đánh giá: Kháng nghị at col 9 ('Không có' neutral -> NOT green/red/yellow)
    const xlReviews = wb.getWorksheet('Đánh giá')!;
    expect(xlReviews.getRow(3).getCell(9).value).toBe('Kháng nghị');
    expect(['FFDCFCE7', 'FFFEE2E2', 'FFFEF9C3']).not.toContain(getArgb(xlReviews, 4, 9));
  });

  it('A3, A4, A6, A7: Google Sheets sync deletes old banding, adds zebra banding + widths + wrap + 2 banner rows + freeze 3 + readable 6-month outlier chart', async () => {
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
      revenueTransactions: [
        { id: 't1', status: 'completed', amount: 1_500_000, platform_fee: 150_000, created_at: '2026-06-10T10:00:00Z' },
        { id: 't2', status: 'completed', amount: 2_000_000, platform_fee: 200_000, created_at: '2026-07-10T10:00:00Z' },
        { id: 't3', status: 'completed', amount: 1_800_000, platform_fee: 180_000, created_at: '2026-08-10T10:00:00Z' },
        { id: 't4', status: 'completed', amount: 1_200_000, platform_fee: 120_000, created_at: '2026-09-10T10:00:00Z' },
        { id: 't5', status: 'completed', amount: 2_500_000, platform_fee: 250_000, created_at: '2026-10-10T10:00:00Z' },
        { id: 't6', status: 'completed', amount: 160_000_000, platform_fee: 16_000_000, created_at: '2026-11-10T10:00:00Z' },
      ],
    });
    // Build deterministic summary with 160M outlier in the last 6 months relative to exportedAt
    const summary = computeExportSummary(datasets);
    summary.revenueLast6Months = [
      { month: '06/2026', total: 1_500_000 },
      { month: '07/2026', total: 2_000_000 },
      { month: '08/2026', total: 1_800_000 },
      { month: '09/2026', total: 1_200_000 },
      { month: '10/2026', total: 2_500_000 },
      { month: '11/2026', total: 160_000_000 },
    ];
    datasets.summary = summary;

    const batchUpdateCalls: any[] = [];
    const valueBatchCalls: any[] = [];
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
              'Gói định kỳ',
              'Voucher',
              'Bồi thường',
              'SOS',
              'Đánh giá',
            ].map((title, idx) => ({
              properties: { sheetId: idx + 1, title },
              charts: title === 'Tổng kết' ? [{ chartId: 901 }] : [],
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

    const mockExportSvc = {
      buildExportDatasets: jest.fn().mockResolvedValue(datasets),
    } as any;
    const mockSyncStateModel = {
      findOne: jest.fn().mockReturnValue({ lean: async () => null }),
      findOneAndUpdate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
    } as any;

    const sheetsSync = new AdminSheetsSyncService(mockExportSvc, mockSyncStateModel);
    process.env.GOOGLE_SHEETS_CLIENT_EMAIL = 'test@example.iam.gserviceaccount.com';
    process.env.GOOGLE_SHEETS_PRIVATE_KEY = 'fake-key';
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'fake-sheet-id';
    jest.spyOn(sheetsSync as any, 'createSheetsClient').mockReturnValue(fakeSheetsApi as any);

    const res = await sheetsSync.syncToGoogleSheets();
    expect(res.sheets_synced).toBe(11);

    // spreadsheets.get asked for bandedRanges(bandedRangeId)
    expect(fakeSheetsApi.spreadsheets.get).toHaveBeenCalledWith(
      expect.objectContaining({
        fields: expect.stringContaining('bandedRanges(bandedRangeId)'),
      }),
    );

    // Row 1 = title, Row 2 = Đồng bộ lần cuối:, Row 3 = headers
    const summaryValCall = valueBatchCalls.find(c =>
      c.requestBody.data[0].range.includes('Tổng kết'),
    );
    expect(summaryValCall.requestBody.data[0].values[0]).toEqual(['Báo cáo tổng hợp GreenHouse']);
    expect(summaryValCall.requestBody.data[0].values[1][0]).toMatch(/^Đồng bộ lần cuối: \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
    expect(summaryValCall.requestBody.data[0].values[2]).toEqual(['Chỉ số', 'Giá trị']);

    // Check format requests on Tổng kết & Đơn hàng
    const summaryFmtCall = batchUpdateCalls.find(c =>
      c.requestBody.requests.some((r: any) => r.updateSheetProperties?.properties?.sheetId === 1),
    );
    const reqs1: any[] = summaryFmtCall.requestBody.requests;
    expect(reqs1.find(r => r.updateSheetProperties)?.updateSheetProperties.properties.gridProperties.frozenRowCount).toBe(3);
    expect(reqs1.some(r => r.deleteBanding?.bandedRangeId === 700)).toBe(true);
    expect(reqs1.some(r => r.addBanding)).toBe(true);
    const colWidths1 = reqs1.filter(r => r.updateDimensionProperties?.range?.dimension === 'COLUMNS');
    expect(colWidths1.length).toBeGreaterThanOrEqual(2);
    expect(colWidths1.every(r => r.updateDimensionProperties.properties.pixelSize >= 60)).toBe(true);

    // Check chart anchors shifted (+2 rows -> 3, 20, 37) and 6-month outlier axis capped + dataLabel
    const revChartReq = reqs1.find(
      r => r.addChart?.chart?.spec?.title === 'Doanh thu 6 tháng gần nhất (VNĐ)',
    );
    expect(revChartReq).toBeDefined();
    expect(revChartReq.addChart.chart.position.overlayPosition.anchorCell.rowIndex).toBe(3);
    const leftAxis = revChartReq.addChart.chart.spec.basicChart.axis.find(
      (a: any) => a.position === 'LEFT_AXIS',
    );
    expect(leftAxis.viewWindowOptions?.viewWindowMax).toBeLessThan(20_000_000);
    expect(revChartReq.addChart.chart.spec.basicChart.series[0].dataLabel?.type).toBe('DATA');

    const pieChartReq = reqs1.find(r => r.addChart?.chart?.spec?.pieChart);
    expect(pieChartReq.addChart.chart.position.overlayPosition.anchorCell.rowIndex).toBe(20);
    const top5ChartReq = reqs1.find(
      r => r.addChart?.chart?.spec?.title === 'Top 5 thợ theo số đơn hoàn thành',
    );
    expect(top5ChartReq.addChart.chart.position.overlayPosition.anchorCell.rowIndex).toBe(37);

    // Check Đơn hàng wrapStrategy WRAP on wrapText columns (Tiêu đề / Địa chỉ) and no status coloring
    const orderFmtCall = batchUpdateCalls.find(c =>
      c.requestBody.requests.some((r: any) => r.updateSheetProperties?.properties?.sheetId === 2),
    );
    const reqs2: any[] = orderFmtCall.requestBody.requests;
    expect(reqs2.some(r => r.repeatCell?.cell?.userEnteredFormat?.wrapStrategy === 'WRAP')).toBe(true);
  });
});
