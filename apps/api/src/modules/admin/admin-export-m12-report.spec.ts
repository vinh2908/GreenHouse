import ExcelJS from 'exceljs';
import {
  AdminExportService,
  CURRENCY_FORMAT,
  EXCEL_SHEET_NAMES,
  PERCENT_FORMAT,
  buildSheetValuesMatrix,
  computeExportSummary,
} from './admin-export.service';
import { AdminSheetsSyncService } from './admin-sheets-sync.service';

describe('Mục 12 — Commercial Excel & Google Sheets 8-tab Report', () => {
  it('uses exact 8 Vietnamese tabs, Dashboard-parity net revenue (payment - refund - commission), and excludes deleted users', async () => {
    const q = (res: any) => ({
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(res),
    });

    const jobModel = {
      find: jest.fn().mockReturnValue(
        q([
          {
            _id: '507f1f77bcf86cd799439011',
            title: 'Tổng vệ sinh căn hộ',
            customer_id: 'u-cust',
            helper_id: 'u-help',
            service_id: 'svc-1',
            total_price: 500_000,
            platform_fee: 75_000,
            status: 'completed',
            payment_status: 'paid',
            requested_tier: 'plus',
            created_at: new Date('2026-12-10T04:00:00Z'),
          },
        ]),
      ),
      db: {
        collection: jest.fn().mockReturnValue({
          find: jest.fn().mockReturnValue({ toArray: jest.fn().mockResolvedValue([]) }),
        }),
      },
    } as any;

    const svc = new AdminExportService(
      jobModel,
      { find: jest.fn().mockReturnValue({ lean: () => ({ exec: async () => [] }) }) } as any,
      {
        find: jest.fn().mockReturnValue(
          q([
            {
              _id: 'tx-pay',
              job_id: '507f1f77bcf86cd799439011',
              user_id: 'u-cust',
              type: 'payment',
              status: 'success',
              amount: 500_000,
              created_at: new Date('2026-12-10T04:05:00Z'),
            },
            {
              _id: 'tx-comm',
              job_id: '507f1f77bcf86cd799439011',
              user_id: 'u-help',
              type: 'commission',
              status: 'success',
              amount: 50_000,
              created_at: new Date('2026-12-10T04:05:00Z'),
            },
            {
              // Should NOT be added to net revenue!
              _id: 'tx-earn',
              job_id: '507f1f77bcf86cd799439011',
              user_id: 'u-help',
              type: 'earning',
              status: 'success',
              amount: 425_000,
              created_at: new Date('2026-12-10T04:05:00Z'),
            },
          ]),
        ),
      } as any,
      { find: jest.fn().mockReturnValue({ lean: () => ({ exec: async () => [] }) }) } as any,
      {
        find: jest.fn().mockReturnValue(
          q([
            {
              _id: 'hp-1',
              user_id: 'u-help',
              status: 'online',
              verification_status: 'approved',
              rating: 5,
              completed_jobs: 10,
              completion_rate: 100,
            },
            {
              // Orphan / deleted user helper -> must be excluded to match Dashboard!
              _id: 'hp-deleted',
              user_id: 'u-deleted',
              status: 'online',
              verification_status: 'approved',
              completed_jobs: 99,
            },
          ]),
        ),
      } as any,
      {
        find: jest.fn().mockReturnValue(
          q([
            {
              _id: 'u-cust',
              full_name: 'Khách A',
              phone: '0332209577',
              roles: ['customer'],
              status: 'active',
              is_verified: true,
              created_at: new Date('2026-12-01T00:00:00Z'),
            },
            {
              _id: 'u-help',
              full_name: 'Thợ Vinh',
              phone: '0365290805',
              roles: ['helper'],
              status: 'active',
              is_verified: true,
              created_at: new Date('2026-12-01T00:00:00Z'),
            },
          ]),
        ),
      } as any,
      {
        find: jest.fn().mockReturnValue({
          lean: () => ({
            exec: async () => [
              {
                _id: 'svc-1',
                name: 'Tổng vệ sinh',
                pricing_model: 'quote',
                base_price: 90_000,
                platform_fee_percent: 15,
                status: 'active',
              },
            ],
          }),
        }),
      } as any,
      { find: jest.fn().mockReturnValue(q([])) } as any,
      { find: jest.fn().mockReturnValue(q([])) } as any,
    );

    const datasets = await svc.buildExportDatasets();
    expect(datasets.helpers).toHaveLength(1);
    expect(datasets.summary!.totalRevenue).toBe(450_000); // 500k payment - 50k commission (earning excluded!)
    expect(datasets.summary!.totalUsers).toBe(2);
    expect(datasets.summary!.onlineHelpers).toBe(1);

    const buffer = await svc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);

    expect(wb.worksheets.map(w => w.name)).toEqual([...EXCEL_SHEET_NAMES]);
    expect(EXCEL_SHEET_NAMES).toEqual([
      'Tổng quan',
      'Doanh thu theo tháng',
      'Đơn hàng',
      'Giao dịch',
      'Người dùng',
      'Thợ',
      'Đánh giá',
      'Dịch vụ',
    ]);

    const overview = wb.getWorksheet('Tổng quan')!;
    expect(overview.pageSetup.orientation).toBe('landscape');
    expect(overview.pageSetup.paperSize).toBe(9);
    expect(overview.headerFooter.oddFooter).toContain('GreenHouse');

    const helperSheet = wb.getWorksheet('Thợ')!;
    // Phone col (col 4) preserved as text '@', completion col (col 10) formatted as '0.0%', balance col (col 11) '#,##0" ₫"'
    expect(helperSheet.getRow(4).getCell(4).value).toBe('0365290805');
    expect(helperSheet.getRow(4).getCell(4).numFmt).toBe('@');
    expect(helperSheet.getRow(4).getCell(10).numFmt).toBe(PERCENT_FORMAT);
    expect(helperSheet.getRow(4).getCell(11).numFmt).toBe(CURRENCY_FORMAT);
    expect(helperSheet.autoFilter).toBeTruthy();
  });

  it('Google Sheets sync builds 8 tabs, preserves leading-zero phones, creates 2 charts without deleting outside tabs, and logs audit event', async () => {
    const prevEnv = {
      GOOGLE_SHEETS_CLIENT_EMAIL: process.env.GOOGLE_SHEETS_CLIENT_EMAIL,
      GOOGLE_SHEETS_PRIVATE_KEY: process.env.GOOGLE_SHEETS_PRIVATE_KEY,
      GOOGLE_SHEETS_SPREADSHEET_ID: process.env.GOOGLE_SHEETS_SPREADSHEET_ID,
    };
    process.env.GOOGLE_SHEETS_CLIENT_EMAIL = 'svc@test.iam.gserviceaccount.com';
    process.env.GOOGLE_SHEETS_PRIVATE_KEY = 'fake-key';
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'fake-sheet-id';

    const datasets = {
      jobs: [
        {
          id: 'j1',
          title: 'Giúp việc nhà',
          customer_name: 'Khách A',
          customer_phone: '0332209577',
          helper_name: 'Thợ Vinh',
          service_name: 'Giúp việc theo giờ',
          address: 'Đà Nẵng',
          total_price: 200_000,
          platform_fee: 30_000,
          status: 'completed',
          payment_status: 'paid',
          requested_tier: 'standard',
          created_at: new Date('2026-12-10T04:00:00Z'),
        },
      ],
      revenueTransactions: [
        {
          id: 'tx1',
          job_id: 'j1',
          user_name: 'Khách A',
          user_phone: '0332209577',
          type: 'payment',
          description: 'Thanh toán đơn',
          amount: 200_000,
          platform_fee: 30_000,
          status: 'success',
          created_at: new Date('2026-12-10T04:00:00Z'),
        },
      ],
      users: [
        {
          id: 'u1',
          full_name: 'Khách A',
          phone: '0332209577',
          email: '',
          roles: ['customer'],
          roles_label: 'Khách hàng',
          status: 'active',
          is_verified: 'Đã xác minh',
          total_jobs: 1,
          completed_jobs: 1,
          total_spent: 200_000,
          created_at: new Date('2026-12-01T00:00:00Z'),
        },
      ],
      helpers: [
        {
          id: 'h1',
          full_name: 'Thợ Vinh',
          phone: '0365290805',
          status: 'online',
          verification_status: 'approved',
          rating: 5,
          score: 96,
          completed_jobs: 1,
          completion_ratio: 1,
          balance: 170_000,
          created_at: new Date('2026-12-01T00:00:00Z'),
        },
      ],
      reviews: [],
      services: [
        {
          id: 's1',
          name: 'Giúp việc theo giờ',
          category_name: 'Dọn dẹp',
          pricing_model_label: 'Theo giờ / Báo giá',
          base_price: 75_000,
          platform_fee_ratio: 0.15,
          status_label: 'Đang hoạt động',
          total_jobs: 1,
          completed_jobs: 1,
          completed_value: 200_000,
        },
      ],
    };

    const valueCalls: any[] = [];
    const batchCalls: any[] = [];
    const fakeApi = {
      spreadsheets: {
        get: jest.fn().mockResolvedValue({
          data: {
            properties: { locale: 'vi_VN' },
            sheets: [
              ...EXCEL_SHEET_NAMES.map((title, idx) => ({
                properties: { sheetId: idx + 1, title },
                charts: [],
                bandedRanges: [],
              })),
              {
                properties: { sheetId: 999, title: 'GhiChuRiengCuaKhach' },
                charts: [],
                bandedRanges: [],
              },
            ],
          },
        }),
        values: {
          clear: jest.fn().mockResolvedValue({}),
          batchUpdate: jest.fn().mockImplementation(async (arg: any) => {
            valueCalls.push(arg);
            return {};
          }),
        },
        batchUpdate: jest.fn().mockImplementation(async (arg: any) => {
          batchCalls.push(arg);
          return {};
        }),
      },
    };

    const auditMock = { record: jest.fn().mockResolvedValue(undefined) } as any;
    const syncSvc = new AdminSheetsSyncService(
      { buildExportDatasets: jest.fn().mockResolvedValue(datasets) } as any,
      {
        findOne: jest.fn().mockReturnValue({ lean: async () => null }),
        findOneAndUpdate: jest.fn().mockReturnValue({ exec: async () => ({}) }),
      } as any,
      auditMock,
    );
    jest.spyOn(syncSvc as any, 'createSheetsClient').mockReturnValue(fakeApi as any);

    const res = await syncSvc.syncToGoogleSheets({
      sub: 'admin-1',
      full_name: 'Admin Test',
      phone: '0999999999',
    });

    expect(res.sheets_synced).toBe(8);
    expect(auditMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'sheets.sync',
        targetId: 'google_sheets',
      }),
    );

    // Ensure outside tab 'GhiChuRiengCuaKhach' was NEVER deleted
    const allRequests = batchCalls.flatMap(c => c.requestBody.requests);
    expect(allRequests.some((r: any) => r.deleteSheet)).toBe(false);

    // Ensure phone number keeps leading apostrophe for USER_ENTERED in Sheets
    const helperValCall = valueCalls.find(c => c.requestBody.data?.[0]?.range?.startsWith("'Thợ'"));
    expect(helperValCall.requestBody.data[0].values[3][3]).toBe("'0365290805");

    // Ensure 2 dynamic charts (Column + Pie) were added on Tổng quan
    const charts = allRequests.filter((r: any) => r.addChart).map((r: any) => r.addChart.chart);
    expect(charts).toHaveLength(2);
    expect(charts.some((c: any) => c.spec.basicChart?.chartType === 'COLUMN')).toBe(true);
    expect(charts.some((c: any) => c.spec.pieChart)).toBe(true);

    // Ensure computeExportSummary tracks truncatedTabs note in matrix when present
    const truncSummary = computeExportSummary({
      ...datasets,
      truncatedTabs: [{ tab: 'Đơn hàng', total: 60000, exported: 50000 }],
    });
    const truncMatrices = buildSheetValuesMatrix({ ...datasets, summary: truncSummary });
    expect(String(truncMatrices[0].rows[0][0])).toContain('LƯU Ý GIỚI HẠN DỮ LIỆU');

    Object.entries(prevEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  });
});
