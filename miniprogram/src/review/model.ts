import { ApiError, invalidResponse, isRecord } from '../api/contract';
import { shiftDate } from '../nutrition/model';
import { trackingDates } from '../tracking/dates';

const goals = { LOSS: '减重', MAINTENANCE: '维持体重', GAIN: '增重' };
const recommendations = {
  INSUFFICIENT_DATA: '记录不足，暂不建议调整',
  HOLD: '维持当前热量目标',
  INCREASE_ENERGY: '提高每日热量目标',
  DECREASE_ENERGY: '降低每日热量目标',
};
const reasons: Readonly<Record<string, string>> = {
  MINIMUM_COVERAGE_NOT_MET: '体重或饮食记录天数不足。',
  ENERGY_ADHERENCE_TOO_LOW: '记录中的热量达标率偏低。',
  TREND_BELOW_PLAN_RANGE: '体重变化率低于方案目标区间。',
  TREND_ABOVE_PLAN_RANGE: '体重变化率高于方案目标区间。',
  TREND_WITHIN_PLAN_RANGE: '体重变化率在方案目标区间内。',
};
const planGuidance = 'Targets are planning estimates, not medical prescriptions or guaranteed outcomes.';
const reviewLimitation = 'This deterministic review is a planning aid, not medical advice or a diagnosis. Proposed changes are not applied automatically.';

export function reviewDates(timeZone: string, now?: Date) {
  const dates = trackingDates(timeZone, now);
  if (!dates) return undefined;
  // The earliest window must start within tracking history. Its end is six days later.
  const firstDate = shiftDate(dates.firstDate, 6);
  return firstDate ? { today: dates.today, firstDate } : undefined;
}

export function isReviewId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function parseActivePlan(data: unknown) {
  if (!isRecord(data) || data.status !== 'ACTIVE') throw invalidResponse();
  const guidance = readText(data.guidance);
  return {
    goalLabel: readLabel(goals, data.goal),
    energyMinKcalPerDay: readInteger(data.energyMinKcalPerDay),
    energyMaxKcalPerDay: readInteger(data.energyMaxKcalPerDay),
    weeklyWeightChangeMinPercent: readNumber(data.weeklyWeightChangeMinPercent),
    weeklyWeightChangeMaxPercent: readNumber(data.weeklyWeightChangeMaxPercent),
    bmi: readNumber(data.bmi),
    bmrKcalPerDay: readInteger(data.bmrKcalPerDay),
    tdeeKcalPerDay: readInteger(data.tdeeKcalPerDay),
    guidance: guidance === planGuidance ? '这些目标是规划估算值，非医疗处方，不保证实际结果。' : guidance,
  };
}

export function parseWeeklyReview(data: unknown) {
  if (!isRecord(data) || !isReviewId(data.id)) throw invalidResponse();
  const windowStart = readText(data.windowStart);
  const windowEnd = readText(data.windowEnd);
  if (shiftDate(windowStart, 6) !== windowEnd) throw invalidResponse();
  const weightObservationDays = readInteger(data.weightObservationDays);
  const trend = readNullable(data.weightTrendPercent, readNumber);
  const adherence = readNullable(data.nutritionAdherencePercent, readInteger);
  const energyDelta = readInteger(data.proposedEnergyDeltaKcalPerDay);
  const reason = readText(data.reason);
  const limitation = readText(data.limitation);
  return {
    id: data.id, windowStart, windowEnd,
    versionNo: readInteger(data.versionNo),
    weightObservationDays,
    averageWeightKg: readNullable(data.averageWeightKg, readNumber),
    trendText: trend === null ? (weightObservationDays < 3 ? '体重记录不足 3 天，暂无趋势。' : '暂无体重趋势。') : `${trend}%`,
    nutritionLoggedDays: readInteger(data.nutritionLoggedDays),
    adherenceText: adherence === null ? '这段时间没有饮食记录，暂无热量达标率。' : `${adherence}%`,
    stepsObservedDays: readInteger(data.stepsObservedDays),
    averageSteps: readNullable(data.averageSteps, readInteger),
    sleepObservedDays: readInteger(data.sleepObservedDays),
    averageSleepMinutes: readNullable(data.averageSleepMinutes, readInteger),
    trainingDays: readInteger(data.trainingDays),
    totalTrainingMinutes: readInteger(data.totalTrainingMinutes),
    recommendationLabel: readLabel(recommendations, data.recommendation),
    energyDeltaText: `${energyDelta > 0 ? '+' : ''}${energyDelta} kcal/天`,
    reasonText: Object.prototype.hasOwnProperty.call(reasons, reason) ? reasons[reason] : reason,
    limitation: limitation === reviewLimitation ? '复盘仅供规划参考，不能用于医疗建议或诊断。系统不会自动应用方案变更。' : limitation,
  };
}

export type ActivePlan = ReturnType<typeof parseActivePlan>;
export type WeeklyReview = ReturnType<typeof parseWeeklyReview>;

function readLabel(labels: Readonly<Record<string, string>>, value: unknown) {
  if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(labels, value)) throw invalidResponse();
  return labels[value];
}

function readText(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw invalidResponse();
  return value;
}

function readNumber(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalidResponse();
  return value;
}

function readInteger(value: unknown) {
  const number = readNumber(value);
  if (!Number.isSafeInteger(number)) throw invalidResponse();
  return number;
}

function readNullable(value: unknown, read: (value: unknown) => number) {
  return value === null ? null : read(value);
}

export function planError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === 'PROFILE_REQUIRED') return '请先完善个人档案，再查看当前方案。';
    if (error.code === 'NETWORK_ERROR') return '网络异常，无法读取当前方案。请检查网络后重试。';
    if (error.code === 'API_NOT_CONFIGURED') return '小程序服务连接尚未配置。';
  }
  return '暂时无法读取当前方案，请稍后重试。';
}

export const invalidReviewDate = '请选择档案时区内、最近 90 天历史范围内的完整 7 天窗口结束日期。';

export function reviewError(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'INVALID_WEEKLY_REVIEW_REQUEST': case 'VALIDATION_ERROR': case 'INVALID_REQUEST':
        return '复盘窗口结束日期无效，请重新选择。';
      case 'WEEKLY_REVIEW_NOT_FOUND': return '找不到这份复盘。你可以选择日期重新生成。';
      case 'INVALID_WEEKLY_REVIEW_ID': return '复盘链接无效。你可以选择日期重新生成。';
      case 'WEEKLY_REVIEW_PREREQUISITE_NOT_MET': return '生成复盘需要完整的个人档案和生效方案。请完善档案，并在网页端启用方案后重试。';
      case 'PROFILE_NOT_FOUND': case 'PROFILE_REQUIRED': return '请先在首页完善个人档案，再生成复盘。';
      case 'NETWORK_ERROR': return '网络异常，请检查连接后重试。';
      case 'API_NOT_CONFIGURED': return '小程序服务连接尚未配置。';
    }
  }
  return '暂时无法完成复盘操作，请稍后重试。';
}
