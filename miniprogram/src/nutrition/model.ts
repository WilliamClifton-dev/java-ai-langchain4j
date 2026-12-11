import { FormValidationError } from '../ui/form-error';
import { ApiError, invalidResponse, isRecord } from '../api/contract';

export const sexes = [{ value: 'FEMALE', label: '女' }, { value: 'MALE', label: '男' }] as const;
export const activities = [
  { value: 'SEDENTARY', label: '久坐' }, { value: 'LIGHT', label: '轻度活动' },
  { value: 'MODERATE', label: '中度活动' }, { value: 'VERY_ACTIVE', label: '高强度活动' },
] as const;
export const zones = ['Asia/Shanghai', 'Asia/Hong_Kong', 'UTC'] as const;
export const mealTypes = [
  { value: 'BREAKFAST', label: '早餐' }, { value: 'LUNCH', label: '午餐' }, { value: 'DINNER', label: '晚餐' },
  { value: 'SNACK', label: '加餐' }, { value: 'OTHER', label: '其他' },
] as const;

export type MealType = typeof mealTypes[number]['value'];
export type Unit = 'G' | 'ML';
export type Source = 'NONE' | 'MANUAL' | 'MEALS';
export interface Macros { energyKcal: number; proteinG: number; carbohydrateG: number; fatG: number }
export interface Totals extends Macros { fiberG: number | null; sodiumMg: number | null }
export interface FoodBasis {
  name: string; brand: string | null; basisQuantity: number; basisUnit: Unit; caloriesKcal: number;
  proteinG: number; carbohydrateG: number; fatG: number; fiberG: number | null; sodiumMg: number | null;
}
export interface Food extends FoodBasis { id: string; active: boolean }
export interface FoodPage { items: Food[]; page: number; pageSize: number; totalItems: number }
export interface MealItem { id: string; foodId: string; amount: number; unit: Unit; snapshot: FoodBasis; contribution: Totals }
export interface Meal { id: string; localDate: string; mealType: MealType; localTime: string | null; version: number; items: MealItem[]; subtotal: Totals }
export interface Day { localDate: string; nutritionSource: Source; nutrition: Macros | null; mealTotals: Totals | null; meals: Meal[] }
export interface DraftItem { itemId: string; foodId: string; amount: string; unit: Unit }
export interface MealDraft { mealType: string; localTime: string; items: DraftItem[] }
export interface MealPayload { mealType: MealType; localTime: string | null; items: (({ itemId: string } | { foodId: string }) & { amount: number; unit: Unit })[] }
export interface ProfileDraft {
  dateOfBirth: string; calculationSex: string; heightCm: string; currentWeightKg: string; targetWeightKg: string; activityLevel: string; timeZone: string;
}
export interface ProfilePayload extends Omit<ProfileDraft, 'heightCm' | 'currentWeightKg' | 'targetWeightKg'> {
  heightCm: number; currentWeightKg: number; targetWeightKg: number;
}

export function profileDraft(value: unknown): ProfileDraft {
  if (!isRecord(value)) throw invalidResponse();
  const { dateOfBirth, calculationSex, heightCm, currentWeightKg, targetWeightKg, activityLevel, timeZone } = value;
  if (typeof dateOfBirth !== 'string' || !shiftDate(dateOfBirth, 0) || typeof calculationSex !== 'string'
      || !sexes.some(item => item.value === calculationSex) || typeof activityLevel !== 'string'
      || !activities.some(item => item.value === activityLevel) || typeof timeZone !== 'string' || !timeZone.trim()
      || ![heightCm, currentWeightKg, targetWeightKg].every(value => typeof value === 'number' && Number.isFinite(value))) {
    throw invalidResponse();
  }
  return { dateOfBirth, calculationSex, heightCm: String(heightCm), currentWeightKg: String(currentWeightKg),
    targetWeightKg: String(targetWeightKg), activityLevel, timeZone };
}

export function zonedToday(zone: string, now = new Date()): string | undefined {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const part = (key: string) => parts.find(piece => piece.type === key)?.value;
    const formatted = `${part('year')}-${part('month')}-${part('day')}`;
    if (shiftDate(formatted, 0)) return formatted;
  } catch { /* Some Mini Program JS engines lack IANA timezone support. */ }
  if (zone === zones[0] || zone === zones[1]) return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  if (zone === 'UTC' || zone === 'Etc/UTC') return now.toISOString().slice(0, 10);
  return undefined;
}

export function shiftDate(date: string, days: number): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const utc = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== date) return undefined;
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

export function profilePayload(input: ProfileDraft, today: string): ProfilePayload {
  const { dateOfBirth, calculationSex, activityLevel, timeZone } = input;
  if (!shiftDate(today, 0) || !zonedToday(timeZone)) throw new FormValidationError('请选择当前设备可识别的资料时区。');
  if (!shiftDate(dateOfBirth, 0) || dateOfBirth >= today) throw new FormValidationError('请选择早于今天的有效出生日期。');
  if (!sexes.some(option => option.value === calculationSex)) throw new FormValidationError('请选择用于计算的性别。');
  if (!activities.some(option => option.value === activityLevel)) throw new FormValidationError('请选择活动水平。');
  return { dateOfBirth, calculationSex, activityLevel, timeZone,
    heightCm: measure(input.heightCm, 100, 250, '身高'),
    currentWeightKg: measure(input.currentWeightKg, 30, 350, '当前体重'),
    targetWeightKg: measure(input.targetWeightKg, 30, 350, '目标体重') };
}

function measure(raw: string, min: number, max: number, label: string): number {
  const value = Number(raw);
  if (!/^\d+(?:\.\d+)?$/.test(raw.trim()) || !Number.isFinite(value) || value < min || value > max) {
    throw new FormValidationError(`${label}须在 ${min}–${max} 之间。`);
  }
  return value;
}

export function mealPayload(draft: MealDraft): MealPayload {
  const type = mealTypes.find(option => option.value === draft.mealType);
  if (!type) throw new FormValidationError('请选择餐次类型。');
  if (draft.localTime && !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(draft.localTime)) throw new FormValidationError('请选择有效的用餐时间。');
  if (!draft.items.length) throw new FormValidationError('请至少添加一项食品。');
  if (draft.items.length > 50) throw new FormValidationError('每餐最多添加 50 项食品。');
  const items = draft.items.map((item, index) => {
    const amount = Number(item.amount);
    if (!/^\d+(?:\.\d{1,3})?$/.test(item.amount.trim()) || amount < .001 || amount > 5000) {
      throw new FormValidationError(`第 ${index + 1} 项份量须在 0.001–5000 之间，最多三位小数。`);
    }
    if (item.unit !== 'G' && item.unit !== 'ML') throw new FormValidationError('食品基准单位无效，请重新选择。');
    if (!item.itemId && !item.foodId) throw new FormValidationError('请为每个餐项选择食品。');
    // An existing item refers to its own snapshot, not the current catalog entry.
    return { ...(item.itemId ? { itemId: item.itemId } : { foodId: item.foodId }), amount, unit: item.unit };
  });
  return { mealType: type.value, localTime: draft.localTime || null, items };
}

export function mealTag(version: number, header?: string): string {
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('餐次版本无效，请重新加载。');
  const tag = `"${version}"`;
  if (header !== undefined && header !== tag) throw new Error('餐次版本不一致，请重新加载。');
  return header ?? tag;
}

export function unitLabel(unit: Unit): string { return unit === 'G' ? 'g' : 'mL'; }
export function nutrient(value: number | null, unit: string): string { return value == null ? '未知' : `${value} ${unit}`; }
export function mealLabel(type: MealType): string { return mealTypes.find(option => option.value === type)?.label ?? '餐次'; }

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'MEAL_NUTRITION_SOURCE_CONFLICT': return '该日已有全天汇总，不能与逐餐记录混用。';
      case 'MEAL_FOOD_UNAVAILABLE': case 'FOOD_NOT_FOUND': return '食品已停用或不存在，请移除该项并重新选择。';
      case 'TRACKING_IDEMPOTENCY_CONFLICT': return '本次提交与已有记录冲突，已请求刷新，请核对后再操作。';
      case 'MEAL_VERSION_CONFLICT': case 'MEAL_VERSION_REQUIRED': return '餐次已更新，请先查看最新版本，再决定是否修改或删除。';
      case 'MEAL_NOT_FOUND': return '这餐已被删除或不可用，不能继续修改。';
      case 'MEAL_LIMIT_EXCEEDED': return '餐次或当日营养总量已达上限，未保存本次更改。';
      case 'PROFILE_REQUIRED': return '请先完成档案补录，再查看饮食记录。';
      case 'INVALID_PROFILE': return '档案不符合要求，请核对填写内容。';
      case 'NETWORK_ERROR': return '网络异常，请检查连接后重试。';
      case 'API_NOT_CONFIGURED': return '小程序服务连接尚未配置。';
      case 'INVALID_TRACKING_REQUEST': return '日期或记录参数无效。请选择资料时区内最近 90 天的日期。';
      case 'INVALID_MEAL_REQUEST': case 'INVALID_REQUEST': case 'VALIDATION_ERROR': return '请核对输入内容，再重试。';
    }
    if (error.status === 412 || error.status === 428) return '餐次版本已变化，请先查看最新记录。';
    if (error.status === 409) return '记录状态已变化，请核对最新记录后再试。';
  }
  return '暂时无法完成操作，请稍后重试。';
}

