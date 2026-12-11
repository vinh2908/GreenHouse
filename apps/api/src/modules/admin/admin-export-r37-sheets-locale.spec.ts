import ExcelJS from 'exceljs';
import * as adminExportModule from './admin-export.service';
import { AdminExportDatasets, AdminExportService, EXCEL_SHEET_NAMES } from './admin-export.service';
import { AdminSheetsSyncService } from './admin-sheets-sync.service';

function makeSampleDatasets(): AdminExportDatasets {
  return {
    jobs: [
      {
        id: 'j1',
        title: 'Dọn nhà, lau kính',
        customer_name: 'Khách A',
        customer_phone: '0332209577',
        helper_name: 'Thợ 1',
        service_name: 'Giúp việc theo giờ',
        address: '123 Lê Lợi, Q1, Đà Nẵng',
        total_price: 600_000,
        platform_fee: 90_000,
        status: 'completed',
        payment_status: 'paid',
        requested_tier: 'standard',
        created_at: new Date('2026-11-15T09:00:00Z'),
      },
      {
        id: 'j2',
        title: 'Sửa điện, nước',
        customer_name: 'Khách B',
        customer_phone: '0901112222',
        helper_name: 'Chưa gán',
        service_name: 'Sửa điện gia dụng',
        address: '45 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
        total_price: 400_000,
        platform_fee: 60_000,
        status: 'open',
        payment_status: 'unpaid',
        requested_tier: 'standard',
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
        total_jobs: 1,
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
        comment: 'Làm sạch sẽ, đúng giờ',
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
        name: 'Giúp việc theo giờ',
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

async function runSyncWithLocale(datasets: AdminExportDatasets, locale?: string) {
  const prevEnv = {
    GOOGLE_SHEETS_CLIENT_EMAIL: process.env.GOOGLE_SHEETS_CLIENT_EMAIL,
    GOOGLE_SHEETS_PRIVATE_KEY: process.env.GOOGLE_SHEETS_PRIVATE_KEY,
    GOOGLE_SHEETS_SPREADSHEET_ID: process.env.GOOGLE_SHEETS_SPREADSHEET_ID,
  };
  process.env.GOOGLE_SHEETS_CLIENT_EMAIL = 'test@example.iam.gserviceaccount.com';
  process.env.GOOGLE_SHEETS_PRIVATE_KEY = 'fake-key';
  process.env.GOOGLE_SHEETS_SPREADSHEET_ID = 'fake-sheet-id';

  const getCalls: any[] = [];
  const valueBatchCalls: any[] = [];

  const fakeSheetsApi = {
    spreadsheets: {
      get: jest.fn().mockImplementation(async (arg: any) => {
        getCalls.push(arg);
        return {
          data: {
            ...(locale !== undefined ? { properties: { locale } } : {}),
            sheets: EXCEL_SHEET_NAMES.map((title, idx) => ({
              properties: { sheetId: idx + 1, title },
              charts: [],
              bandedRanges: [],
            })),
          },
        };
      }),
      values: {
        clear: jest.fn().mockResolvedValue({}),
        batchUpdate: jest.fn().mockImplementation(async (arg: any) => {
          valueBatchCalls.push(arg);
          return {};
        }),
      },
      batchUpdate: jest.fn().mockResolvedValue({}),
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

  try {
    const result = await syncSvc.syncToGoogleSheets();
    return { result, getCalls, valueBatchCalls };
  } finally {
    Object.entries(prevEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  }
}

function getSheetValues(valueBatchCalls: any[], sheetName: string): any[][] {
  const call = valueBatchCalls.find(c =>
    String(c.requestBody?.data?.[0]?.range ?? '').startsWith(`'${sheetName}'!`),
  );
  if (!call) throw new Error(`Missing values.batchUpdate call for sheet ${sheetName}`);
  return call.requestBody.data[0].values;
}

describe('R37 + Mục 12 — Google Sheets locale formula separator (vi_VN uses ;) while Excel preserves comma (,)', () => {
  it('1. FAIL-ON-OLD: fetches properties.locale via spreadsheets.get, converts Sheets Tổng quan formula separators to ; for vi_VN, and leaves Excel formulas with commas', async () => {
    const datasets = makeSampleDatasets();
    const { result, getCalls, valueBatchCalls } = await runSyncWithLocale(datasets, 'vi_VN');

    const summaryValues = getSheetValues(valueBatchCalls, 'Tổng quan');
    const summaryByLabel = new Map<string, string>();
    for (const row of summaryValues.slice(3)) {
      summaryByLabel.set(String(row[0]), String(row[1] ?? ''));
    }

    const commaArgFormulaLabels = [
      'Thợ đã duyệt e-KYC',
      'Thợ đang trực tuyến',
      'Đơn hoàn thành',
      'Đơn đã hủy',
      'Điểm đánh giá trung bình',
    ];
    for (const label of commaArgFormulaLabels) {
      const f = summaryByLabel.get(label)!;
      expect(f).toBeTruthy();
      expect(f.startsWith('=')).toBe(true);
      expect(f).toContain(';');
      expect(f).not.toContain(',');
    }

    expect(summaryByLabel.get('Đơn hoàn thành')).toBe(`=COUNTIF('Đơn hàng'!J4:J5;"Hoàn thành")`);
    expect(summaryByLabel.get('Điểm đánh giá trung bình')).toBe(
      `=IFERROR(ROUND(AVERAGEIF('Đánh giá'!F4:F4;">0");2);0)`,
    );

    expect(getCalls[0]?.fields).toContain('properties');
    expect(getCalls[0]?.fields).toContain('locale');
    expect((result as any).spreadsheet_locale).toBe('vi_VN');

    // Excel export (buildWorkbookBuffer) keeps commas in formulas
    const exportSvc = Object.create(AdminExportService.prototype) as AdminExportService;
    const buffer = await exportSvc.buildWorkbookBuffer(datasets);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    const xlSummary = wb.getWorksheet('Tổng quan')!;

    const xlFormulaMap = new Map<string, string>();
    xlSummary.eachRow((row, rowNumber) => {
      if (rowNumber <= 3) return;
      const label = String(row.getCell(1).value ?? '');
      const val = row.getCell(2).value as any;
      if (label && val && typeof val === 'object' && typeof val.formula === 'string') {
        xlFormulaMap.set(label, val.formula);
      }
    });

    expect(xlFormulaMap.get('Đơn hoàn thành')).toBe(`COUNTIF('Đơn hàng'!J4:J5,"Hoàn thành")`);
    expect(xlFormulaMap.get('Điểm đánh giá trung bình')).toBe(
      `IFERROR(ROUND(AVERAGEIF('Đánh giá'!F4:F4,">0"),2),0)`,
    );
  });

  it('2. Preserves commas inside string literals, escaped quotes, quoted sheet names, and normal text cells when converting Sheets formulas for vi_VN', async () => {
    const datasets = makeSampleDatasets();
    const realMatrices = adminExportModule.buildSheetValuesMatrix(datasets);
    const fakeSummary = {
      ...realMatrices[0],
      rows: [
        ...realMatrices[0].rows,
        [
          'Kiểm tra chuỗi có dấu phẩy',
          `=COUNTIF('Đơn hàng, 2026'!B4:B5,"Dọn nhà, lau kính")&" / "&IFERROR(ROUND(AVERAGEIF('Đánh giá'!F4:F5,">0"),2),0)`,
          '',
          '',
          '',
          '',
        ],
        ['Kiểm tra quote escape', `=COUNTIF('Đơn hàng'!B4:B5,"A ""b, c"" d")`, '', '', '', ''],
      ],
    };
    const spy = jest
      .spyOn(adminExportModule, 'buildSheetValuesMatrix')
      .mockReturnValue([fakeSummary, ...realMatrices.slice(1)]);

    try {
      const { valueBatchCalls } = await runSyncWithLocale(datasets, 'vi');
      const summaryValues = getSheetValues(valueBatchCalls, 'Tổng quan');
      const custom1 = summaryValues.find(r => r[0] === 'Kiểm tra chuỗi có dấu phẩy')?.[1];
      const custom2 = summaryValues.find(r => r[0] === 'Kiểm tra quote escape')?.[1];

      expect(custom1).toBe(
        `=COUNTIF('Đơn hàng, 2026'!B4:B5;"Dọn nhà, lau kính")&" / "&IFERROR(ROUND(AVERAGEIF('Đánh giá'!F4:F5;">0");2);0)`,
      );
      expect(custom2).toBe(`=COUNTIF('Đơn hàng'!B4:B5;"A ""b, c"" d")`);

      const jobsValues = getSheetValues(valueBatchCalls, 'Đơn hàng');
      expect(jobsValues[3][2]).toBe('Dọn nhà, lau kính');
      expect(jobsValues[3][6]).toBe('123 Lê Lợi, Q1, Đà Nẵng');
    } finally {
      spy.mockRestore();
    }
  });

  it('3. Respects spreadsheet locale: en_US keeps comma separators while vi / vi-VN / fr_FR / de_DE use semicolons', async () => {
    const datasets = makeSampleDatasets();

    const enSync = await runSyncWithLocale(datasets, 'en_US');
    const enSummary = getSheetValues(enSync.valueBatchCalls, 'Tổng quan');
    const enDone = enSummary.find(r => r[0] === 'Đơn hoàn thành')?.[1];
    expect(enDone).toBe(`=COUNTIF('Đơn hàng'!J4:J5,"Hoàn thành")`);
    expect((enSync.result as any).spreadsheet_locale).toBe('en_US');

    for (const semiLocale of ['vi', 'vi-VN', 'fr_FR', 'de_DE']) {
      const syncRes = await runSyncWithLocale(datasets, semiLocale);
      const summaryVals = getSheetValues(syncRes.valueBatchCalls, 'Tổng quan');
      const doneFormula = summaryVals.find(r => r[0] === 'Đơn hoàn thành')?.[1];
      expect(doneFormula).toBe(`=COUNTIF('Đơn hàng'!J4:J5;"Hoàn thành")`);
    }
  });
});
