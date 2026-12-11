import { FormValidationError } from '../ui/form-error';
import { invalidResponse } from '../api/contract';
import { requireTrackingDate } from './dates';

export const dailyFields = {
  metrics: [
    { key: 'weightKg', label: '体重', unit: 'kg', min: 30, max: 350, integer: false },
    { key: 'steps', label: '步数', unit: '步', min: 0, max: 100000, integer: true },
    { key: 'activityMinutes', label: '活动时长', unit: '分钟', min: 0, max: 1440, integer: true },
    { key: 'sleepMinutes', label: '睡眠时长', unit: '分钟', min: 0, max: 1440, integer: true },
    { key: 'sleepQuality', label: '睡眠质量', unit: '分', min: 1, max: 5, integer: true },
  ],
  manual: [
    { key: 'energyKcal', label: '热量', unit: 'kcal', min: 0, max: 10000, integer: true },
    { key: 'proteinG', label: '蛋白质', unit: 'g', min: 0, max: 1000, integer: false },
    { key: 'carbohydrateG', label: '碳水', unit: 'g', min: 0, max: 1000, integer: false },
    { key: 'fatG', label: '脂肪', unit: 'g', min: 0, max: 1000, integer: false },
  ],
} as const;

export type DailyKind = keyof typeof dailyFields;
export type DailyField = typeof dailyFields[DailyKind][number];
export type DailyDraft = Partial<Record<DailyField['key'], string>>;
export type DailyPayload = { readonly localDate: string } & Readonly<Partial<Record<DailyField['key'], number>>>;
export type DailyOutcome = 'saved' | 'conflict';
export const dailyOutcomeEvent = 'dailyOutcome';
export const dailyKinds = {
  metrics: { title: '身体指标', conflict: '该日已有身体指标记录，不可重复录入或覆盖。' },
  manual: { title: '全天手动营养', conflict: '该日已有营养记录（逐餐或全天汇总），不可重复录入或覆盖。' },
} as const;
export const isDailyKind = (value: unknown): value is DailyKind => value === 'metrics' || value === 'manual';
export const isDailyOutcome = (value: unknown): value is DailyOutcome => value === 'saved' || value === 'conflict';

function validValue(field: DailyField, value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= field.min && value <= field.max && (!field.integer || Number.isInteger(value));
}

export function dailyPayload(kind: DailyKind, localDate: string, draft: DailyDraft, today: string): DailyPayload {
  requireTrackingDate(localDate, today);
  const values: Partial<Record<DailyField['key'], number>> = {};
  for (const field of dailyFields[kind]) {
    const raw = draft[field.key]?.trim() ?? '';
    if (!raw) {
      if (kind === 'manual') throw new FormValidationError(`请输入${field.label}。`);
      continue;
    }
    const value = Number(raw);
    const pattern = field.integer ? /^\d+$/ : /^(?:\d+(?:\.\d+)?|\.\d+)$/;
    if (!pattern.test(raw) || !validValue(field, value)) {
      throw new FormValidationError(`${field.label}须为 ${field.min}–${field.max} ${field.unit}之间的${field.integer ? '整数' : '数值'}。`);
    }
    values[field.key] = value;
  }
  if (Object.keys(values).length === 0) throw new FormValidationError('请至少填写一项身体指标。');
  return { localDate, ...values };
}

export function readDailyFields(kind: DailyKind, record: Record<string, unknown>) {
  const rows = [];
  for (const field of dailyFields[kind]) {
    const value = record[field.key];
    if (kind === 'metrics' && value == null) continue;
    if (!validValue(field, value)) throw invalidResponse();
    rows.push({ key: field.key, label: field.label, unit: field.unit, value });
  }
  if (!rows.length) throw invalidResponse();
  return rows;
}
