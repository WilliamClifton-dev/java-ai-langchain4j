import type { QueryClient } from '@tanstack/react-query';
import type { MealType } from '../api/domain';
import { isApiError } from '../api/http';

export const mealTypes: Record<MealType, string> = {
  BREAKFAST: '早餐', LUNCH: '午餐', DINNER: '晚餐', SNACK: '加餐', OTHER: '其他',
};

export const dayKey = (date: string) => ['tracking', 'day', date] as const;
export const mealsKey = (date: string) => ['tracking', 'meals', date] as const;
export const dateKey = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
};

export function trackingDateRange(timeZone: string, now = new Date()) {
  // Profiles use Java ZoneId, which accepts fixed offsets as well as IANA zones.
  const offset = /^(?:UTC|GMT|UT)?([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(timeZone);
  const seconds = offset ? (Number(offset[2]) * 3600 + Number(offset[3]) * 60 + Number(offset[4] ?? 0)) * (offset[1] === '-' ? -1 : 1) : 0;
  let max: string;
  try {
    max = offset ? dateKey(new Date(now.getTime() + seconds * 1000), 'UTC') : dateKey(now, ['Z', 'UT'].includes(timeZone) ? 'UTC' : timeZone);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
  const [year, month, day] = max.split('-').map(Number);
  return { max, min: dateKey(new Date(Date.UTC(year, month - 1, day - 90)), 'UTC') };
}

export function newKey(prefix: string) {
  return globalThis.crypto?.randomUUID?.() ?? `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function refreshNutrition(client: QueryClient, date: string) {
  return Promise.all([dayKey(date), mealsKey(date)].map((queryKey) => client.invalidateQueries({ queryKey, exact: true })));
}

export function mealError(error: unknown) {
  if (!isApiError(error)) return '请求未完成，请检查网络后重试。';
  if (error.status === 401) return '登录已失效，请重新登录。';
  if (error.status === 403) return '请求被拒绝，请刷新页面后重试；若仍失败，请重新登录。';
  if (error.status === 404) return '这条记录已不存在或不可访问，已请求刷新当天记录。';
  if (error.status === 412 || error.status === 428) return '此餐次已被其他操作修改，请从刷新后的记录重新编辑。';
  if (['MEAL_NUTRITION_SOURCE_CONFLICT', 'TRACKING_DATE_CONFLICT'].includes(error.code)) {
    return '当天的营养记录方式已变化，已请求刷新当天状态。';
  }
  if (error.code === 'TRACKING_IDEMPOTENCY_CONFLICT') return '本次提交与已记录的请求冲突。请核对当天记录，再决定是否开始新操作。';
  if (error.code === 'MEAL_FOOD_UNAVAILABLE') return '有食品已停用或不可用，请重新选择食品。';
  if (error.code === 'MEAL_LIMIT_EXCEEDED') return `记录超出允许范围：${error.message}`;
  if (error.status >= 500) return `服务暂时不可用，请稍后重试。${error.message}`;
  const details = Object.values(error.details).filter((value): value is string => typeof value === 'string');
  return [error.message, ...details].join(' · ');
}

// Caller must not reuse a key for a different canonical payload.
export function parsePortion(raw: string) {
  if (!/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(raw.trim())) return undefined;
  const value = Number(raw);
  return value >= 0.001 && value <= 5000 ? value : undefined;
}
