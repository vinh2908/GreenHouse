'use client';

import { useState } from 'react';
import { Calendar } from 'lucide-react';
import { Button, Input } from '@/components/ui';

export type DateRangePreset = 'all' | 'today' | '7d' | '30d' | 'this_month' | 'custom';

export interface DateRangeValue {
  preset: DateRangePreset;
  from?: string;
  to?: string;
}

function formatVnYmd(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(date);
}

export function computePresetRange(preset: DateRangePreset): DateRangeValue {
  if (preset === 'all') {
    return { preset: 'all', from: undefined, to: undefined };
  }
  const now = new Date();
  const todayStr = formatVnYmd(now);
  if (preset === 'today') {
    return { preset: 'today', from: todayStr, to: todayStr };
  }
  if (preset === '7d') {
    const start = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    return { preset: '7d', from: formatVnYmd(start), to: todayStr };
  }
  if (preset === '30d') {
    const start = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
    return { preset: '30d', from: formatVnYmd(start), to: todayStr };
  }
  if (preset === 'this_month') {
    const [y, m] = todayStr.split('-');
    return { preset: 'this_month', from: `${y}-${m}-01`, to: todayStr };
  }
  return { preset: 'custom', from: todayStr, to: todayStr };
}

const PRESETS: Array<{ value: Exclude<DateRangePreset, 'custom'>; label: string }> = [
  { value: 'all', label: 'Tất cả' },
  { value: 'today', label: 'Hôm nay' },
  { value: '7d', label: '7 ngày' },
  { value: '30d', label: '30 ngày' },
  { value: 'this_month', label: 'Tháng này' },
];

export function DateRangeFilter({
  value,
  onChange,
  presets = PRESETS,
  className = '',
}: {
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
  presets?: Array<{ value: Exclude<DateRangePreset, 'custom'>; label: string }>;
  className?: string;
}) {
  const [customFrom, setCustomFrom] = useState(value.from || formatVnYmd(new Date()));
  const [customTo, setCustomTo] = useState(value.to || formatVnYmd(new Date()));

  const handlePresetClick = (preset: Exclude<DateRangePreset, 'custom'>) => {
    const next = computePresetRange(preset);
    if (next.from) setCustomFrom(next.from);
    if (next.to) setCustomTo(next.to);
    onChange(next);
  };

  const handleCustomApply = () => {
    onChange({
      preset: 'custom',
      from: customFrom || undefined,
      to: customTo || undefined,
    });
  };

  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground mr-1">
        <Calendar className="h-3.5 w-3.5" />
        Khoảng thời gian:
      </span>
      {presets.map(p => (
        <Button
          key={p.value}
          type="button"
          size="sm"
          variant={value.preset === p.value ? 'default' : 'outline'}
          onClick={() => handlePresetClick(p.value)}
        >
          {p.label}
        </Button>
      ))}
      <Button
        type="button"
        size="sm"
        variant={value.preset === 'custom' ? 'default' : 'outline'}
        onClick={() =>
          onChange({
            preset: 'custom',
            from: customFrom || value.from,
            to: customTo || value.to,
          })
        }
      >
        Tùy chọn
      </Button>

      {value.preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 ml-1">
          <Input
            type="date"
            value={customFrom}
            onChange={e => setCustomFrom(e.target.value)}
            className="h-8 w-36 text-xs"
            aria-label="Từ ngày"
          />
          <span className="text-xs text-muted-foreground">đến</span>
          <Input
            type="date"
            value={customTo}
            onChange={e => setCustomTo(e.target.value)}
            className="h-8 w-36 text-xs"
            aria-label="Đến ngày"
          />
          <Button type="button" size="sm" variant="secondary" onClick={handleCustomApply}>
            Áp dụng
          </Button>
        </div>
      )}
    </div>
  );
}
