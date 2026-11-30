import { invalidResponse, isRecord } from '../api/contract';
import { session } from '../auth/runtime';
import { nutrition } from '../nutrition/runtime';
import { readTrainingSummary } from '../training/runtime';
import { DailyKind, DailyPayload, dailyKinds, readDailyFields } from './daily-model';
import { createTrackingWrites, trackingPath } from './write';

// The server rounds weights/macros; validate the receipt shape and presence, not raw decimal equality.
function validateReceipt(kind: DailyKind, record: Record<string, unknown>, body: Readonly<DailyPayload>) {
  const rows = readDailyFields(kind, record);
  if (kind === 'metrics' && rows.length !== Object.keys(body).length - 1) throw invalidResponse();
  if (rows.some(({ key, value }) => body[key] === undefined || (Number.isInteger(body[key]) && value !== body[key]))) throw invalidResponse();
}
export const dailyWrites = {
  metrics: createTrackingWrites<DailyPayload>('daily-metrics', (record, body) => validateReceipt('metrics', record, body)),
  manual: createTrackingWrites<DailyPayload>('nutrition', (record, body) => validateReceipt('manual', record, body)),
};

async function readDay(date: string) {
  const { data } = await session.request({ path: `${trackingPath}/days/${date}` });
  if (!isRecord(data) || data.localDate !== date) throw invalidResponse();
  return data;
}

function readMetrics(metric: unknown, date: string) {
  if (metric === null) return null;
  if (!isRecord(metric) || metric.localDate !== date || typeof metric.id !== 'string' || !metric.id) throw invalidResponse();
  return readDailyFields('metrics', metric);
}

export async function dailySummary(date: string) {
  const day = await readDay(date);
  return { metricRows: readMetrics(day.metric, date), ...readTrainingSummary(day, date) };
}

export async function dailyBlock(kind: DailyKind, date: string) {
  if (kind === 'metrics') return readMetrics((await readDay(date)).metric, date) ? dailyKinds.metrics.conflict : '';
  // Daily summary nutrition alone does not identify whether it is manual or meal-derived.
  const day = await nutrition.day(date);
  if (!day || day.localDate !== date || !['NONE', 'MANUAL', 'MEALS'].includes(day.nutritionSource)) throw invalidResponse();
  return day.nutritionSource === 'NONE' ? '' : dailyKinds.manual.conflict;
}
