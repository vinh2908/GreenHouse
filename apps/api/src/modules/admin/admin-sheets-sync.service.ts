import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { sheets_v4 } from 'googleapis/build/src/apis/sheets/v4';
import {
  AdminExportService,
  buildSheetValuesMatrix,
  CURRENCY_FORMAT,
  DATE_FORMAT,
  formatVnTimestamp,
  PERCENT_FORMAT,
  SheetValuesMatrix,
  SummaryChartRange,
} from './admin-export.service';
import { AdminActor, AdminAuditService } from './admin-audit.service';
import { AdminSyncState, AdminSyncStateDocument } from './schemas/admin-sync-state.schema';

const MISSING_GOOGLE_CONFIG_MSG =
  'Chưa cấu hình Google Sheets — làm theo 5 bước trong apps/api/.env.example';

const THIN_BORDER_SIDE: sheets_v4.Schema$Border = {
  style: 'SOLID',
  width: 1,
  color: { red: 0.58, green: 0.639, blue: 0.722 },
};

const TOTAL_TOP_BORDER_SIDE: sheets_v4.Schema$Border = {
  style: 'SOLID_MEDIUM',
  width: 2,
  color: { red: 0.2, green: 0.255, blue: 0.333 },
};

const HEADER_FILL: sheets_v4.Schema$Color = { red: 0.063, green: 0.725, blue: 0.506 };
const SECTION_FILL: sheets_v4.Schema$Color = { red: 0.925, green: 0.992, blue: 0.961 };
const SECTION_TEXT: sheets_v4.Schema$Color = { red: 0.024, green: 0.373, blue: 0.275 };
const SUBHEADER_FILL: sheets_v4.Schema$Color = { red: 0.886, green: 0.91, blue: 0.941 };
const TOTAL_FILL: sheets_v4.Schema$Color = { red: 0.945, green: 0.961, blue: 0.976 };
const WHITE_TEXT: sheets_v4.Schema$Color = { red: 1, green: 1, blue: 1 };

const SEMICOLON_FORMULA_LANGS = new Set([
  'af',
  'az',
  'be',
  'bg',
  'ca',
  'cs',
  'da',
  'de',
  'el',
  'es',
  'et',
  'eu',
  'fi',
  'fr',
  'gl',
  'hr',
  'hu',
  'hy',
  'id',
  'is',
  'it',
  'ka',
  'kk',
  'ky',
  'lt',
  'lv',
  'mk',
  'nb',
  'nl',
  'nn',
  'no',
  'pl',
  'pt',
  'ro',
  'ru',
  'sk',
  'sl',
  'sq',
  'sr',
  'sv',
  'tr',
  'uk',
  'uz',
  'vi',
]);

const COMMA_FORMULA_LOCALE_OVERRIDES = new Set([
  'es_419',
  'es_do',
  'es_gt',
  'es_hn',
  'es_mx',
  'es_ni',
  'es_pa',
  'es_pe',
  'es_sv',
]);

/** Resolve Google Sheets formula argument separator (';' vs ',') from spreadsheet properties.locale. */
export function getSheetsFormulaSeparator(locale?: string | null): ',' | ';' {
  if (!locale) return ',';
  const normalized = String(locale).trim().replace(/-/g, '_').toLowerCase();
  if (!normalized) return ',';
  if (COMMA_FORMULA_LOCALE_OVERRIDES.has(normalized)) return ',';
  const primaryLang = normalized.split('_')[0];
  return SEMICOLON_FORMULA_LANGS.has(primaryLang) ? ';' : ',';
}

/** Convert unquoted comma argument separators in a Sheets formula for semicolon-locale spreadsheets. */
export function localizeFormulaForSheets(
  cellValue: string | number,
  locale?: string | null,
): string | number {
  if (typeof cellValue !== 'string' || !cellValue.startsWith('=')) {
    return cellValue;
  }
  if (getSheetsFormulaSeparator(locale) !== ';') {
    return cellValue;
  }

  let out = '';
  let inDoubleQuote = false;
  let inSingleQuote = false;

  for (let i = 0; i < cellValue.length; i += 1) {
    const ch = cellValue[i];
    if (ch === '"' && !inSingleQuote) {
      if (inDoubleQuote && cellValue[i + 1] === '"') {
        out += '""';
        i += 1;
        continue;
      }
      inDoubleQuote = !inDoubleQuote;
      out += ch;
    } else if (ch === "'" && !inDoubleQuote) {
      if (inSingleQuote && cellValue[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === ',' && !inDoubleQuote && !inSingleQuote) {
      out += ';';
    } else {
      out += ch;
    }
  }
  return out;
}

export interface SheetsSyncResult {
  spreadsheet_url: string;
  sheets_synced: number;
  total_rows: number;
  synced_at: string;
  spreadsheet_locale?: string;
  formula_separator?: ',' | ';';
  tab_errors?: Array<{ sheet: string; error: string }>;
}

export interface SheetsSyncStatusResult {
  configured: boolean;
  spreadsheet_url: string | null;
  last_synced_at: string | null;
  last_status: 'success' | 'failed' | null;
  last_error: string | null;
  sheets_synced: number;
  total_rows: number;
}

function escapePhoneForUserEntered(val: string | number): string | number {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (!trimmed || trimmed.startsWith("'")) return val;
  if (/^0\d+$/.test(trimmed)) return `'${trimmed}`;
  return trimmed;
}

@Injectable()
export class AdminSheetsSyncService {
  constructor(
    private readonly adminExportService: AdminExportService,
    @InjectModel(AdminSyncState.name)
    private readonly syncStateModel: Model<AdminSyncStateDocument>,
    @Optional() private readonly adminAuditService?: AdminAuditService,
  ) {}

  private getGoogleConfig() {
    const clientEmail = (process.env.GOOGLE_SHEETS_CLIENT_EMAIL ?? '').trim();
    const rawKey = process.env.GOOGLE_SHEETS_PRIVATE_KEY ?? '';
    const privateKey = rawKey.replace(/\\n/g, '\n').trim();
    const spreadsheetId = (process.env.GOOGLE_SHEETS_SPREADSHEET_ID ?? '').trim();
    const configured = Boolean(clientEmail && privateKey && spreadsheetId);
    return { configured, clientEmail, privateKey, spreadsheetId };
  }

  private createSheetsClient(clientEmail: string, privateKey: string): sheets_v4.Sheets {
    const { google } = require('googleapis');
    const auth = new google.auth.JWT({
      email: clientEmail,
      key: privateKey,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    return google.sheets({ version: 'v4', auth });
  }

  private buildColumnChartRequest(
    sheetId: number,
    title: string,
    xAxisTitle: string,
    yAxisTitle: string,
    range: SummaryChartRange,
    anchorRow: number,
    anchorCol: number,
    options?: {
      leftAxisMax?: number;
      showDataLabels?: boolean;
    },
  ): sheets_v4.Schema$Request {
    const leftAxis: sheets_v4.Schema$BasicChartAxis = {
      position: 'LEFT_AXIS',
      title: yAxisTitle,
      ...(options?.leftAxisMax !== undefined
        ? {
            viewWindowOptions: {
              viewWindowMode: 'EXPLICIT',
              viewWindowMin: 0,
              viewWindowMax: options.leftAxisMax,
            },
          }
        : {}),
    };
    const chartSeries: sheets_v4.Schema$BasicChartSeries = {
      series: {
        sourceRange: {
          sources: [
            {
              sheetId,
              startRowIndex: range.startRow,
              endRowIndex: range.endRow,
              startColumnIndex: 1,
              endColumnIndex: 2,
            },
          ],
        },
      },
      targetAxis: 'LEFT_AXIS',
      ...(options?.showDataLabels ? { dataLabel: { type: 'DATA' } } : {}),
    };

    return {
      addChart: {
        chart: {
          spec: {
            title,
            basicChart: {
              chartType: 'COLUMN',
              legendPosition: 'NO_LEGEND',
              axis: [{ position: 'BOTTOM_AXIS', title: xAxisTitle }, leftAxis],
              domains: [
                {
                  domain: {
                    sourceRange: {
                      sources: [
                        {
                          sheetId,
                          startRowIndex: range.startRow,
                          endRowIndex: range.endRow,
                          startColumnIndex: 0,
                          endColumnIndex: 1,
                        },
                      ],
                    },
                  },
                },
              ],
              series: [chartSeries],
              headerCount: 0,
            },
          },
          position: {
            overlayPosition: {
              anchorCell: { sheetId, rowIndex: anchorRow, columnIndex: anchorCol },
              widthPixels: 580,
              heightPixels: 320,
            },
          },
        },
      },
    };
  }

  private buildPieChartRequest(
    sheetId: number,
    title: string,
    range: SummaryChartRange,
    anchorRow: number,
    anchorCol: number,
  ): sheets_v4.Schema$Request {
    return {
      addChart: {
        chart: {
          spec: {
            title,
            pieChart: {
              legendPosition: 'RIGHT_LEGEND',
              domain: {
                sourceRange: {
                  sources: [
                    {
                      sheetId,
                      startRowIndex: range.startRow,
                      endRowIndex: range.endRow,
                      startColumnIndex: 0,
                      endColumnIndex: 1,
                    },
                  ],
                },
              },
              series: {
                sourceRange: {
                  sources: [
                    {
                      sheetId,
                      startRowIndex: range.startRow,
                      endRowIndex: range.endRow,
                      startColumnIndex: 1,
                      endColumnIndex: 2,
                    },
                  ],
                },
              },
            },
          },
          position: {
            overlayPosition: {
              anchorCell: { sheetId, rowIndex: anchorRow, columnIndex: anchorCol },
              widthPixels: 580,
              heightPixels: 320,
            },
          },
        },
      },
    };
  }

  private buildTabFormatRequests(
    sheetId: number,
    mat: SheetValuesMatrix,
    existingChartIds: number[],
    existingBandedRangeIds: number[] = [],
  ): sheets_v4.Schema$Request[] {
    const requests: sheets_v4.Schema$Request[] = [];
    const totalRows = Math.max(3, 3 + mat.rows.length);
    const totalCols = Math.max(1, mat.headers.length);
    const dataEndRow = mat.hasTotalRow ? totalRows - 1 : totalRows;

    // 0. Remove previous banded ranges before re-applying zebra striping
    for (const bandedRangeId of existingBandedRangeIds) {
      requests.push({ deleteBanding: { bandedRangeId } });
    }

    // 1. Freeze banner + header rows (rows 1-3) and first columns on data tabs
    requests.push({
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: {
            frozenRowCount: 3,
            ...(mat.freezeCols ? { frozenColumnCount: mat.freezeCols } : {}),
          },
        },
        fields: mat.freezeCols
          ? 'gridProperties(frozenRowCount,frozenColumnCount)'
          : 'gridProperties.frozenRowCount',
      },
    });

    // 1b. Adaptive column widths from headers & content (>= 68px)
    for (let colIdx = 0; colIdx < totalCols; colIdx++) {
      const col = mat.columns?.[colIdx];
      let maxChars = col?.width ?? Math.max(14, (mat.headers[colIdx]?.length ?? 10) + 6);
      const sampleRows = Math.min(mat.rows.length, 200);
      for (let r = 0; r < sampleRows; r++) {
        const val = mat.rows[r]?.[colIdx];
        if (val === undefined || val === null) continue;
        const s = String(val);
        if (s.startsWith('=')) continue;
        if (s.length + 3 > maxChars) {
          maxChars = Math.min(col?.wrapText ? 42 : 44, s.length + 3);
        }
      }
      const pixelSize = Math.max(68, Math.round(maxChars * 8 + 18));
      requests.push({
        updateDimensionProperties: {
          range: {
            sheetId,
            dimension: 'COLUMNS',
            startIndex: colIdx,
            endIndex: colIdx + 1,
          },
          properties: { pixelSize },
          fields: 'pixelSize',
        },
      });
    }

    // 1c. AutoFilter on row 3 for data tabs
    if (!mat.summaryMeta) {
      requests.push({
        setBasicFilter: {
          filter: {
            range: {
              sheetId,
              startRowIndex: 2,
              endRowIndex: Math.max(3, dataEndRow),
              startColumnIndex: 0,
              endColumnIndex: totalCols,
            },
          },
        },
      });
    }

    // 2. Thin borders around header (row 3) + populated body
    requests.push({
      updateBorders: {
        range: {
          sheetId,
          startRowIndex: 2,
          endRowIndex: totalRows,
          startColumnIndex: 0,
          endColumnIndex: totalCols,
        },
        top: THIN_BORDER_SIDE,
        bottom: THIN_BORDER_SIDE,
        left: THIN_BORDER_SIDE,
        right: THIN_BORDER_SIDE,
        innerHorizontal: THIN_BORDER_SIDE,
        innerVertical: THIN_BORDER_SIDE,
      },
    });

    // 3. Clear stale body bold/background formatting before applying banding & highlights
    if (totalRows > 3) {
      requests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 3,
            endRowIndex: totalRows,
            startColumnIndex: 0,
            endColumnIndex: totalCols,
          },
          cell: {
            userEnteredFormat: {
              textFormat: {
                bold: false,
                foregroundColor: { red: 0.059, green: 0.09, blue: 0.165 },
              },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      });
    }

    // 3b. Subtle zebra striping on data body (rows 4..dataEndRow)
    if (!mat.summaryMeta && dataEndRow > 3) {
      requests.push({
        addBanding: {
          bandedRange: {
            range: {
              sheetId,
              startRowIndex: 3,
              endRowIndex: dataEndRow,
              startColumnIndex: 0,
              endColumnIndex: totalCols,
            },
            rowProperties: {
              firstBandColor: { red: 1, green: 1, blue: 1 },
              secondBandColor: { red: 0.973, green: 0.98, blue: 0.988 },
            },
          },
        },
      });
    }

    // 4. Title (row 1), Sync timestamp (row 2), and Brand emerald header (row 3)
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: totalCols,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 1, green: 1, blue: 1 },
            textFormat: { bold: true, fontSize: 13, foregroundColor: SECTION_TEXT },
            horizontalAlignment: 'LEFT',
            verticalAlignment: 'MIDDLE',
          },
        },
        fields:
          'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
      },
    });
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          endRowIndex: 2,
          startColumnIndex: 0,
          endColumnIndex: totalCols,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 1, green: 1, blue: 1 },
            textFormat: {
              italic: true,
              fontSize: 10,
              foregroundColor: { red: 0.278, green: 0.333, blue: 0.412 },
            },
            horizontalAlignment: 'LEFT',
            verticalAlignment: 'MIDDLE',
          },
        },
        fields:
          'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
      },
    });
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 2,
          endRowIndex: 3,
          startColumnIndex: 0,
          endColumnIndex: totalCols,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: HEADER_FILL,
            textFormat: { bold: true, foregroundColor: WHITE_TEXT },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
          },
        },
        fields:
          'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
      },
    });

    // 5. Data-sheet currency (#,##0" ₫"), percentage (0.0%), phone (TEXT), date, wrap text, TỔNG CỘNG
    if (!mat.summaryMeta && mat.columns && mat.rows.length > 0) {
      mat.columns.forEach((col, colIdx) => {
        if (col.isCurrency) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: 3,
                endRowIndex: totalRows,
                startColumnIndex: colIdx,
                endColumnIndex: colIdx + 1,
              },
              cell: {
                userEnteredFormat: {
                  numberFormat: { type: 'NUMBER', pattern: CURRENCY_FORMAT },
                },
              },
              fields: 'userEnteredFormat.numberFormat',
            },
          });
        } else if (col.isPercent && dataEndRow > 3) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: 3,
                endRowIndex: dataEndRow,
                startColumnIndex: colIdx,
                endColumnIndex: colIdx + 1,
              },
              cell: {
                userEnteredFormat: {
                  numberFormat: { type: 'PERCENT', pattern: PERCENT_FORMAT },
                },
              },
              fields: 'userEnteredFormat.numberFormat',
            },
          });
        } else if (col.isPhone && dataEndRow > 3) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: 3,
                endRowIndex: dataEndRow,
                startColumnIndex: colIdx,
                endColumnIndex: colIdx + 1,
              },
              cell: {
                userEnteredFormat: {
                  numberFormat: { type: 'TEXT', pattern: '@' },
                },
              },
              fields: 'userEnteredFormat.numberFormat',
            },
          });
        } else if (col.isDate && dataEndRow > 3) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: 3,
                endRowIndex: dataEndRow,
                startColumnIndex: colIdx,
                endColumnIndex: colIdx + 1,
              },
              cell: {
                userEnteredFormat: {
                  numberFormat: { type: 'DATE_TIME', pattern: DATE_FORMAT },
                },
              },
              fields: 'userEnteredFormat.numberFormat',
            },
          });
        }

        if (col.wrapText && dataEndRow > 3) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: 3,
                endRowIndex: dataEndRow,
                startColumnIndex: colIdx,
                endColumnIndex: colIdx + 1,
              },
              cell: {
                userEnteredFormat: {
                  wrapStrategy: 'WRAP',
                  verticalAlignment: 'MIDDLE',
                },
              },
              fields: 'userEnteredFormat(wrapStrategy,verticalAlignment)',
            },
          });
        }
      });

      if (mat.hasTotalRow && totalRows >= 4) {
        requests.push({
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: totalRows - 1,
              endRowIndex: totalRows,
              startColumnIndex: 0,
              endColumnIndex: totalCols,
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: TOTAL_FILL,
                textFormat: { bold: true },
              },
            },
            fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
          },
        });
        requests.push({
          updateBorders: {
            range: {
              sheetId,
              startRowIndex: totalRows - 1,
              endRowIndex: totalRows,
              startColumnIndex: 0,
              endColumnIndex: totalCols,
            },
            top: TOTAL_TOP_BORDER_SIDE,
          },
        });
      }
    }

    // 6. Tổng quan section formatting, number formats & 2 dynamic charts
    if (mat.summaryMeta) {
      for (const rf of mat.summaryMeta.rowFormats ?? []) {
        if (rf.kind === 'section') {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: rf.rowIndex,
                endRowIndex: rf.rowIndex + 1,
                startColumnIndex: 0,
                endColumnIndex: totalCols,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: SECTION_FILL,
                  textFormat: { bold: true, foregroundColor: SECTION_TEXT },
                },
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat)',
            },
          });
        } else if (rf.kind === 'subheader') {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: rf.rowIndex,
                endRowIndex: rf.rowIndex + 1,
                startColumnIndex: 0,
                endColumnIndex: totalCols,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: SUBHEADER_FILL,
                  textFormat: { bold: true },
                },
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
            },
          });
        } else if (rf.kind === 'total') {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: rf.rowIndex,
                endRowIndex: rf.rowIndex + 1,
                startColumnIndex: 0,
                endColumnIndex: totalCols,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: TOTAL_FILL,
                  textFormat: { bold: true },
                },
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat.bold)',
            },
          });
          requests.push({
            updateBorders: {
              range: {
                sheetId,
                startRowIndex: rf.rowIndex,
                endRowIndex: rf.rowIndex + 1,
                startColumnIndex: 0,
                endColumnIndex: totalCols,
              },
              top: TOTAL_TOP_BORDER_SIDE,
            },
          });
        }

        for (const cCol of rf.currencyCols ?? []) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: rf.rowIndex,
                endRowIndex: rf.rowIndex + 1,
                startColumnIndex: cCol,
                endColumnIndex: cCol + 1,
              },
              cell: {
                userEnteredFormat: {
                  numberFormat: { type: 'NUMBER', pattern: CURRENCY_FORMAT },
                },
              },
              fields: 'userEnteredFormat.numberFormat',
            },
          });
        }
        for (const pCol of rf.percentCols ?? []) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: rf.rowIndex,
                endRowIndex: rf.rowIndex + 1,
                startColumnIndex: pCol,
                endColumnIndex: pCol + 1,
              },
              cell: {
                userEnteredFormat: {
                  numberFormat: { type: 'PERCENT', pattern: PERCENT_FORMAT },
                },
              },
              fields: 'userEnteredFormat.numberFormat',
            },
          });
        }
        for (const phCol of rf.phoneCols ?? []) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: rf.rowIndex,
                endRowIndex: rf.rowIndex + 1,
                startColumnIndex: phCol,
                endColumnIndex: phCol + 1,
              },
              cell: {
                userEnteredFormat: {
                  numberFormat: { type: 'TEXT', pattern: '@' },
                },
              },
              fields: 'userEnteredFormat.numberFormat',
            },
          });
        }
      }

      for (const chartId of existingChartIds) {
        requests.push({ deleteEmbeddedObject: { objectId: chartId } });
      }

      if (mat.summaryMeta.revenue7MonthsRange) {
        const sortedRev = (mat.summaryMeta.revenueLast7Months ?? [])
          .map(m => Number(m.net ?? 0))
          .filter(v => Number.isFinite(v) && v >= 0)
          .sort((a, b) => b - a);
        const maxRev = sortedRev[0] ?? 0;
        const secondRev = sortedRev[1] ?? 0;
        const hasOutlier = secondRev > 0 && maxRev > secondRev * 5;
        const leftAxisMax = hasOutlier
          ? Math.ceil((secondRev * 1.4) / 100_000) * 100_000
          : undefined;

        requests.push(
          this.buildColumnChartRequest(
            sheetId,
            'Doanh thu ròng 7 tháng gần nhất (₫)',
            'Tháng',
            'Doanh thu ròng (₫)',
            mat.summaryMeta.revenue7MonthsRange,
            3,
            7,
            hasOutlier ? { leftAxisMax, showDataLabels: true } : { showDataLabels: true },
          ),
        );
      }

      if (mat.summaryMeta.statusRange) {
        requests.push(
          this.buildPieChartRequest(
            sheetId,
            'Phân bố đơn hàng theo trạng thái',
            mat.summaryMeta.statusRange,
            21,
            7,
          ),
        );
      }
    }

    return requests;
  }

  async getStatus(): Promise<SheetsSyncStatusResult> {
    const cfg = this.getGoogleConfig();
    const state = await this.syncStateModel.findOne({ key: 'sheets' }).lean().exec();
    const defaultUrl = cfg.spreadsheetId
      ? `https://docs.google.com/spreadsheets/d/${cfg.spreadsheetId}`
      : null;

    return {
      configured: cfg.configured,
      spreadsheet_url: state?.spreadsheet_url || defaultUrl,
      last_synced_at: state?.last_synced_at ? new Date(state.last_synced_at).toISOString() : null,
      last_status: state?.last_status ?? null,
      last_error: state?.last_error ?? null,
      sheets_synced: Number(state?.sheets_synced ?? 0),
      total_rows: Number(state?.total_rows ?? 0),
    };
  }

  async syncToGoogleSheets(actor?: AdminActor): Promise<SheetsSyncResult> {
    const cfg = this.getGoogleConfig();
    if (!cfg.configured) {
      throw new ServiceUnavailableException(MISSING_GOOGLE_CONFIG_MSG);
    }

    const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${cfg.spreadsheetId}`;
    const syncedAt = new Date();
    const tabErrors: Array<{ sheet: string; error: string }> = [];
    let sheetsSynced = 0;
    let totalRows = 0;

    try {
      const datasets = await this.adminExportService.buildExportDatasets();
      const matrices: SheetValuesMatrix[] = buildSheetValuesMatrix(datasets);

      const sheetsApi = this.createSheetsClient(cfg.clientEmail, cfg.privateKey);
      const sheetGetFields =
        'properties(locale),sheets(properties(sheetId,title),charts(chartId),bandedRanges(bandedRangeId))';
      const initialMeta = await sheetsApi.spreadsheets.get({
        spreadsheetId: cfg.spreadsheetId,
        fields: sheetGetFields,
      });
      const spreadsheetLocale = initialMeta.data.properties?.locale ?? undefined;
      const formulaSeparator = getSheetsFormulaSeparator(spreadsheetLocale);
      const existingTitles = new Set(
        (initialMeta.data.sheets ?? [])
          .map(s => s.properties?.title)
          .filter((t): t is string => !!t),
      );

      // Only add missing GreenHouse report tabs; never delete user tabs outside scope
      const missingTitles = matrices
        .map(m => m.sheetName)
        .filter(name => !existingTitles.has(name));
      if (missingTitles.length > 0) {
        await sheetsApi.spreadsheets.batchUpdate({
          spreadsheetId: cfg.spreadsheetId,
          requestBody: {
            requests: missingTitles.map(title => ({
              addSheet: { properties: { title } },
            })),
          },
        });
      }

      const fullMeta =
        missingTitles.length > 0
          ? await sheetsApi.spreadsheets.get({
              spreadsheetId: cfg.spreadsheetId,
              fields: sheetGetFields,
            })
          : initialMeta;

      const sheetMetaByTitle = new Map<
        string,
        { sheetId: number; chartIds: number[]; bandedRangeIds: number[] }
      >();
      for (const s of fullMeta.data.sheets ?? []) {
        const title = s.properties?.title;
        const sheetId = s.properties?.sheetId;
        if (title && typeof sheetId === 'number') {
          const chartIds = (s.charts ?? [])
            .map(c => c.chartId)
            .filter((id): id is number => typeof id === 'number');
          const bandedRangeIds = (s.bandedRanges ?? [])
            .map(b => b.bandedRangeId)
            .filter((id): id is number => typeof id === 'number');
          sheetMetaByTitle.set(title, { sheetId, chartIds, bandedRangeIds });
        }
      }

      const syncedLine = `Đồng bộ lần cuối: ${formatVnTimestamp(syncedAt)} (Giờ Việt Nam) · Đơn vị tiền: VNĐ (₫)`;

      for (const mat of matrices) {
        try {
          const escapedTitle = mat.sheetName.replace(/'/g, "''");
          await sheetsApi.spreadsheets.values.clear({
            spreadsheetId: cfg.spreadsheetId,
            range: `'${escapedTitle}'!A:ZZ`,
          });

          const titleText =
            mat.sheetName === 'Tổng quan' ? 'BÁO CÁO TỔNG QUAN HỆ THỐNG GREENHOUSE' : mat.sheetName;

          const phoneColsSet = new Set(
            (mat.columns ?? []).map((c, idx) => (c.isPhone ? idx : -1)).filter(idx => idx >= 0),
          );
          const overviewPhoneMap = new Map(
            (mat.summaryMeta?.rowFormats ?? []).map(rf => [
              rf.rowIndex,
              new Set(rf.phoneCols ?? []),
            ]),
          );

          const preparedRows = mat.rows.map((row, rIdx) =>
            row.map((cell, cIdx) => {
              let next =
                formulaSeparator === ';' ? localizeFormulaForSheets(cell, spreadsheetLocale) : cell;
              const isPhoneCell =
                phoneColsSet.has(cIdx) || overviewPhoneMap.get(rIdx + 3)?.has(cIdx) === true;
              if (isPhoneCell) {
                next = escapePhoneForUserEntered(next);
              }
              return next;
            }),
          );

          const values = [[titleText], [syncedLine], mat.headers, ...preparedRows];
          await sheetsApi.spreadsheets.values.batchUpdate({
            spreadsheetId: cfg.spreadsheetId,
            requestBody: {
              valueInputOption: 'USER_ENTERED',
              data: [
                {
                  range: `'${escapedTitle}'!A1`,
                  values,
                },
              ],
            },
          });

          const tabMeta = sheetMetaByTitle.get(mat.sheetName);
          if (tabMeta) {
            const formatRequests = this.buildTabFormatRequests(
              tabMeta.sheetId,
              mat,
              tabMeta.chartIds,
              tabMeta.bandedRangeIds,
            );
            if (formatRequests.length > 0) {
              await sheetsApi.spreadsheets.batchUpdate({
                spreadsheetId: cfg.spreadsheetId,
                requestBody: { requests: formatRequests },
              });
            }
          }

          sheetsSynced += 1;
          totalRows += mat.rows.length;
        } catch (tabErr: any) {
          tabErrors.push({
            sheet: mat.sheetName,
            error: tabErr?.message || String(tabErr),
          });
        }
      }

      const lastError =
        tabErrors.length > 0 ? tabErrors.map(e => `[${e.sheet}] ${e.error}`).join('; ') : undefined;
      const lastStatus: 'success' | 'failed' = sheetsSynced > 0 ? 'success' : 'failed';

      await this.syncStateModel
        .findOneAndUpdate(
          { key: 'sheets' },
          {
            $set: {
              key: 'sheets',
              spreadsheet_url: spreadsheetUrl,
              last_synced_at: syncedAt,
              last_status: lastStatus,
              last_error: lastError ?? null,
              sheets_synced: sheetsSynced,
              total_rows: totalRows,
            },
          },
          { upsert: true, new: true },
        )
        .exec();

      await this.adminAuditService?.record({
        actor,
        action: 'sheets.sync',
        targetType: 'setting',
        targetId: 'google_sheets',
        targetLabel: 'Đồng bộ báo cáo Google Sheets',
        afterSummary: {
          sheets_synced: sheetsSynced,
          total_rows: totalRows,
          tab_count: matrices.length,
          status: lastStatus,
          synced_at: syncedAt.toISOString(),
        },
      });

      return {
        spreadsheet_url: spreadsheetUrl,
        sheets_synced: sheetsSynced,
        total_rows: totalRows,
        synced_at: syncedAt.toISOString(),
        ...(spreadsheetLocale ? { spreadsheet_locale: spreadsheetLocale } : {}),
        formula_separator: formulaSeparator,
        ...(tabErrors.length > 0 ? { tab_errors: tabErrors } : {}),
      };
    } catch (err: any) {
      await this.syncStateModel
        .findOneAndUpdate(
          { key: 'sheets' },
          {
            $set: {
              key: 'sheets',
              spreadsheet_url: spreadsheetUrl,
              last_synced_at: syncedAt,
              last_status: 'failed',
              last_error: err?.message || String(err),
              sheets_synced: sheetsSynced,
              total_rows: totalRows,
            },
          },
          { upsert: true, new: true },
        )
        .exec();
      throw err;
    }
  }
}
