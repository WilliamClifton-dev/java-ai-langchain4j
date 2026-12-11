import { ApiError, invalidResponse, isRecord } from '../api/contract';

const goalLabels = { LOSS: '减重', MAINTENANCE: '维持体重', GAIN: '增重' } as const;
export type Goal = keyof typeof goalLabels;
export const planGoals = (Object.keys(goalLabels) as Goal[]).map(value => ({ value, label: goalLabels[value] }));
export const isGoal = (value: unknown): value is Goal => planGoals.some(goal => goal.value === value);

const stages = {
  DRAFT: { label: '草稿', action: '校验方案' },
  VALIDATED: { label: '已通过校验', action: '确认此方案' },
  CONFIRMED: { label: '已确认，尚未启用', action: '启用此方案' },
  ACTIVE: { label: '已启用', action: '' },
  REPLACED: { label: '已被其他方案替换', action: '' },
} as const;
export type PlanStatus = keyof typeof stages;
const isStatus = (value: unknown): value is PlanStatus => typeof value === 'string' && Object.prototype.hasOwnProperty.call(stages, value);
const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const guidanceEnglish = 'Targets are planning estimates, not medical prescriptions or guaranteed outcomes.';
export const planLimitation = '这些目标是规划估算值，非医疗处方，不保证实际结果。';

export function parsePlanSummary(data: Record<string, unknown>) {
  const { goal, guidance } = data;
  if (!isGoal(goal) || typeof guidance !== 'string' || !guidance.trim()) throw invalidResponse();
  const number = (value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw invalidResponse();
    return value;
  };
  const integer = (value: unknown) => {
    const result = number(value);
    if (!Number.isSafeInteger(result)) throw invalidResponse();
    return result;
  };
  return {
    goalLabel: goalLabels[goal],
    energyMinKcalPerDay: integer(data.energyMinKcalPerDay),
    energyMaxKcalPerDay: integer(data.energyMaxKcalPerDay),
    weeklyWeightChangeMinPercent: number(data.weeklyWeightChangeMinPercent),
    weeklyWeightChangeMaxPercent: number(data.weeklyWeightChangeMaxPercent),
    bmi: number(data.bmi),
    bmrKcalPerDay: integer(data.bmrKcalPerDay),
    tdeeKcalPerDay: integer(data.tdeeKcalPerDay),
    guidance: guidance === guidanceEnglish ? planLimitation : guidance,
  };
}

export function parseVersion(data: unknown) {
  if (!isRecord(data) || !isId(data.planId) || !isId(data.id) || !isGoal(data.goal) || !isStatus(data.status)) throw invalidResponse();
  return { ...parsePlanSummary(data), planId: data.planId, id: data.id, goal: data.goal, status: data.status,
    statusLabel: stages[data.status].label, action: stages[data.status].action };
}
export type PlanVersion = ReturnType<typeof parseVersion>;

export function planWriteError(error: unknown, hasVersion: boolean) {
  let message = '暂时无法处理方案，请稍后重试。';
  let offerProfile = false;
  let offerAssessment = false;
  let needsRestart = false;
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'PLANNING_PREREQUISITE_NOT_MET':
        needsRestart = hasVersion;
        switch (error.details.reason) {
          case 'PROFILE_REQUIRED': message = '请先完善个人档案，再创建体重管理方案。'; offerProfile = true; break;
          case 'SCREENING_REQUIRED': message = '请在个人档案页完成健康筛查，再重试。'; offerProfile = true; break;
          case 'SCREENING_STALE': message = '档案已更新，请在个人档案页重新完成健康筛查，再重试。'; offerProfile = true; break;
          case 'ASSESSMENT_REQUIRED': message = '请先完成 HBTI 测评，再继续制定方案。'; offerAssessment = true; break;
          case 'PROFESSIONAL_REVIEW_REQUIRED': message = '筛查结果暂不允许自动制定方案。建议咨询具备资质的专业人员。'; break;
          case 'NOT_ELIGIBLE': message = '当前档案不支持自动制定体重管理方案。'; break;
          case 'PLAN_INPUTS_CHANGED': message = '档案、筛查结果或测评等方案依据已变化，请重新创建草稿。'; needsRestart = true; break;
          default: message = '方案的前置条件未满足，请检查个人档案、健康筛查和 HBTI 测评。';
        }
        break;
      case 'PROFILE_REQUIRED':
        message = '请先完善个人档案，再创建体重管理方案。'; offerProfile = true; needsRestart = hasVersion; break;
      case 'PLAN_IDEMPOTENCY_CONFLICT':
        message = '本次提交与已有操作冲突，请重新创建草稿。'; needsRestart = true; break;
      case 'PLAN_VERSION_NOT_FOUND':
        message = '找不到此方案，请重新创建草稿。'; needsRestart = true; break;
      case 'INVALID_PLAN_TRANSITION':
        message = '方案状态已更新，请重试以读取最新状态。'; break;
      case 'NETWORK_ERROR': message = '网络连接中断，操作结果尚未确认。请重试本次操作。'; break;
      case 'API_NOT_CONFIGURED': message = '小程序服务连接尚未配置。'; break;
    }
  }
  return { error: message, offerProfile, offerAssessment, needsRestart };
}

export function uncertainPlanWrite(error: unknown) {
  return !(error instanceof ApiError) || error.status === 408 || error.status >= 500
    || error.code === 'NETWORK_ERROR' || error.code === 'INVALID_RESPONSE';
}
