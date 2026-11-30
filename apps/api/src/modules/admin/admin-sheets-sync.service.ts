import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { sheets_v4 } from 'googleapis/build/src/apis/sheets/v4';
import {
  AdminExportService,
  buildSheetValuesMatrix,
  SheetValuesMatrix,
} from './admin-export.service';
import { AdminSyncState, AdminSyncStateDocument } from './schemas/admin-sync-state.schema';

const MISSING_GOOGLE_CONFIG_MSG =
  'Chưa cấu hình Google Sheets — làm theo 5 bước trong apps/api/.env.example';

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
      const meta = await sheetsApi.spreadsheets.get({
        spreadsheetId: cfg.spreadsheetId,
        fields: 'sheets.properties.title',
      });
      const existingTitles = new Set(
        (meta.data.sheets ?? []).map(s => s.properties?.title).filter((t): t is string => !!t),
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
            },
          },
          { upsert: true, new: true },
        )
        .exec()
        .catch(() => undefined);
      throw err;
    }
  }
}
