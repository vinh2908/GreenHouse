import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { sheets_v4 } from 'googleapis/build/src/apis/sheets/v4';
import {
  AdminExportService,
  buildSheetValuesMatrix,
  SheetValuesMatrix,
  SummaryChartRange,
} from './admin-export.service';
import { AdminSyncState, AdminSyncStateDocument } from './schemas/admin-sync-state.schema';

const MISSING_GOOGLE_CONFIG_MSG =
  'Chưa cấu hình Google Sheets — làm theo 5 bước trong apps/api/.env.example';

const THIN_BORDER_SIDE: sheets_v4.Schema$Border = {
  style: 'SOLID',
  width: 1,
  color: { red: 0.851, green: 0.871, blue: 0.89 },
};

const HEADER_FILL: sheets_v4.Schema$Color = { red: 0.063, green: 0.725, blue: 0.506 };
const SECTION_FILL: sheets_v4.Schema$Color = { red: 0.925, green: 0.992, blue: 0.961 };
const SECTION_TEXT: sheets_v4.Schema$Color = { red: 0.024, green: 0.373, blue: 0.275 };
const WHITE_TEXT: sheets_v4.Schema$Color = { red: 1, green: 1, blue: 1 };

export interface SheetsSyncResult {
  spreadsheet_url: string;
  sheets_synced: number;
  total_rows: number;
  synced_at: string;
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

@Injectable()
export class AdminSheetsSyncService {
  constructor(
    private readonly adminExportService: AdminExportService,
    @InjectModel(AdminSyncState.name)
    private readonly syncStateModel: Model<AdminSyncStateDocument>,
  ) {}

  private getGoogleConfig() {
    const clientEmail = (process.env.GOOGLE_SHEETS_CLIENT_EMAIL ?? '').trim();
    const rawKey = process.env.GOOGLE_SHEETS_PRIVATE_KEY ?? '';
    const privateKey = rawKey.replace(/\\n/g, '\n').trim();
    const spreadsheetId = (process.env.GOOGLE_SHEETS_SPREADSHEET_ID ?? '').trim();
    const configured = Boolean(clientEmail && privateKey && spreadsheetId);
    return { clientEmail, privateKey, spreadsheetId, configured };
  }

  private createSheetsClient(clientEmail: string, privateKey: string): sheets_v4.Sheets {
    // Load googleapis at runtime to avoid ts-jest parsing typings for 300+ unrelated Google APIs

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
  ): sheets_v4.Schema$Request {
    return {
      addChart: {
        chart: {
          spec: {
            title,
            basicChart: {
              chartType: 'COLUMN',
              legendPosition: 'NO_LEGEND',
              axis: [
                { position: 'BOTTOM_AXIS', title: xAxisTitle },
                { position: 'LEFT_AXIS', title: yAxisTitle },
              ],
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
              series: [
                {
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
                },
              ],
              headerCount: 0,
            },
          },
          position: {
            overlayPosition: {
              anchorCell: { sheetId, rowIndex: anchorRow, columnIndex: anchorCol },
              widthPixels: 560,
              heightPixels: 310,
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
              widthPixels: 560,
              heightPixels: 310,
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
  ): sheets_v4.Schema$Request[] {
    const requests: sheets_v4.Schema$Request[] = [];
    const totalRows = Math.max(1, 1 + mat.rows.length);
    const totalCols = Math.max(1, mat.headers.length);

    // 1. Freeze row 1
    requests.push({
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: 'gridProperties.frozenRowCount',
      },
    });

    // 2. Thin borders around entire populated table
    requests.push({
      updateBorders: {
        range: {
          sheetId,
          startRowIndex: 0,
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

    // 3. Clear stale body bold/background formatting before applying clean rules
    if (totalRows > 1) {
      requests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 1,
            endRowIndex: totalRows,
            startColumnIndex: 0,
            endColumnIndex: totalCols,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 1, green: 1, blue: 1 },
              textFormat: { bold: false, foregroundColor: { red: 0.059, green: 0.09, blue: 0.165 } },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      });
    }

    // 4. Bold emerald header row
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
            backgroundColor: HEADER_FILL,
            textFormat: { bold: true, foregroundColor: WHITE_TEXT },
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)',
      },
    });

    // 5. Data-sheet currency (#,##0), date (dd/mm/yyyy hh:mm), and TỔNG CỘNG bold row
    if (mat.columns && mat.rows.length > 0) {
      const dateEndRow = mat.hasTotalRow ? totalRows - 1 : totalRows;
      mat.columns.forEach((col, colIdx) => {
        if (col.isCurrency) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: 1,
                endRowIndex: totalRows,
                startColumnIndex: colIdx,
                endColumnIndex: colIdx + 1,
              },
              cell: {
                userEnteredFormat: {
                  numberFormat: { type: 'NUMBER', pattern: '#,##0' },
                },
              },
              fields: 'userEnteredFormat.numberFormat',
            },
          });
        } else if (col.isDate && dateEndRow > 1) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: 1,
                endRowIndex: dateEndRow,
                startColumnIndex: colIdx,
                endColumnIndex: colIdx + 1,
              },
              cell: {
                userEnteredFormat: {
                  numberFormat: { type: 'DATE_TIME', pattern: 'dd/mm/yyyy hh:mm' },
                },
              },
              fields: 'userEnteredFormat.numberFormat',
            },
          });
        }
      });

      if (mat.hasTotalRow && totalRows >= 2) {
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
                textFormat: { bold: true },
              },
            },
            fields: 'userEnteredFormat.textFormat.bold',
          },
        });
      }
    }

    // 6. Tổng kết sections, currency formatting, and 3 embedded charts (rebuilt cleanly each sync)
    if (mat.summaryMeta) {
      for (const rowIdx of mat.summaryMeta.sectionRows) {
        requests.push({
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: rowIdx,
              endRowIndex: rowIdx + 1,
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
      }

      for (const rowIdx of mat.summaryMeta.currencyRows) {
        requests.push({
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: rowIdx,
              endRowIndex: rowIdx + 1,
              startColumnIndex: 1,
              endColumnIndex: 2,
            },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'NUMBER', pattern: '#,##0' },
              },
            },
            fields: 'userEnteredFormat.numberFormat',
          },
        });
      }

      for (const chartId of existingChartIds) {
        requests.push({ deleteEmbeddedObject: { objectId: chartId } });
      }

      if (mat.summaryMeta.revenue6MonthsRange) {
        requests.push(
          this.buildColumnChartRequest(
            sheetId,
            'Doanh thu 6 tháng gần nhất (VNĐ)',
            'Tháng',
            'Doanh thu (VNĐ)',
            mat.summaryMeta.revenue6MonthsRange,
            1,
            4,
          ),
        );
      }

      requests.push(
        this.buildPieChartRequest(sheetId, 'Phân bố trạng thái đơn hàng', mat.summaryMeta.statusRange, 18, 4),
      );

      if (mat.summaryMeta.top5HelpersRange) {
        requests.push(
          this.buildColumnChartRequest(
            sheetId,
            'Top 5 thợ theo số đơn hoàn thành',
            'Thợ',
            'Đơn hoàn thành',
            mat.summaryMeta.top5HelpersRange,
            35,
            4,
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

  async syncToGoogleSheets(): Promise<SheetsSyncResult> {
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
      const initialMeta = await sheetsApi.spreadsheets.get({
        spreadsheetId: cfg.spreadsheetId,
        fields: 'sheets(properties(sheetId,title),charts(chartId))',
      });
      const existingTitles = new Set(
        (initialMeta.data.sheets ?? [])
          .map(s => s.properties?.title)
          .filter((t): t is string => !!t),
      );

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
              fields: 'sheets(properties(sheetId,title),charts(chartId))',
            })
          : initialMeta;

      const sheetMetaByTitle = new Map<string, { sheetId: number; chartIds: number[] }>();
      for (const s of fullMeta.data.sheets ?? []) {
        const title = s.properties?.title;
        const sheetId = s.properties?.sheetId;
        if (title && typeof sheetId === 'number') {
          const chartIds = (s.charts ?? [])
            .map(c => c.chartId)
            .filter((id): id is number => typeof id === 'number');
          sheetMetaByTitle.set(title, { sheetId, chartIds });
        }
      }

      for (const mat of matrices) {
        try {
          const escapedTitle = mat.sheetName.replace(/'/g, "''");
          await sheetsApi.spreadsheets.values.clear({
            spreadsheetId: cfg.spreadsheetId,
            range: `'${escapedTitle}'!A:ZZ`,
          });

          const values = [mat.headers, ...mat.rows];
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

      return {
        spreadsheet_url: spreadsheetUrl,
        sheets_synced: sheetsSynced,
        total_rows: totalRows,
        synced_at: syncedAt.toISOString(),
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
