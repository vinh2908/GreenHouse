import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { apiClient } from './api-client';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Uploaded files keep the host the uploader used (LAN IP, 10.0.2.2 on the emulator),
// which this browser may not reach; re-point them at the API origin the admin uses.
export function mediaUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  const i = url.indexOf('/uploads/');
  if (i === -1) return url;
  const origin = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000/api/v1').replace(
    /\/api\/v1\/?$/,
    '',
  );
  return `${origin}${url.slice(i)}`;
}

export function formatVND(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
  }).format(amount);
}

export function formatDate(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(parsed);
}

export function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(parsed);
}

export interface CsvDownloadResult {
  count: number;
  total: number;
  limit: number;
  truncated: boolean;
  filename: string;
}

export async function downloadCsvFromApi(
  endpoint: string,
  params: Record<string, string | number | boolean | undefined | null> = {},
  fallbackFilename = 'export.csv',
): Promise<CsvDownloadResult> {
  const cleanParams: Record<string, string | number | boolean> = {};
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      cleanParams[k] = v;
    }
  });

  const response = await apiClient.get(endpoint, {
    params: cleanParams,
    responseType: 'blob',
    timeout: 60000,
  });

  const headers = response.headers || {};
  const disposition = String(headers['content-disposition'] || '');
  const filenameMatch = disposition.match(/filename="?([^";]+)"?/i);
  const filename = filenameMatch?.[1] || fallbackFilename;

  const total = Number(headers['x-export-total'] ?? 0) || 0;
  const count = Number(headers['x-export-count'] ?? total) || 0;
  const limit = Number(headers['x-export-limit'] ?? 5000) || 5000;
  const truncated = String(headers['x-export-truncated'] || '').toLowerCase() === 'true';

  const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);

  return { count, total, limit, truncated, filename };
}
