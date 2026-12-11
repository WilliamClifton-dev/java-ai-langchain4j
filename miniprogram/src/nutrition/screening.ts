import { FormValidationError } from '../ui/form-error';
import { invalidResponse, isRecord } from '../api/contract';

export const screeningQuestions = [
  { key: 'pregnantOrBreastfeeding', label: '你目前是否怀孕或正在哺乳？' },
  { key: 'eatingDisorderHistory', label: '你是否有进食障碍史？' },
  { key: 'medicalGuidanceRequired', label: '你是否需要在医疗专业人员指导下管理体重？' },
  { key: 'weightAffectingMedication', label: '你是否正在使用可能影响体重的药物？' },
  { key: 'concerningSymptoms', label: '你目前是否有让你担心的身体症状？' },
] as const;

export type ScreeningKey = typeof screeningQuestions[number]['key'];
export type ScreeningDraft = Partial<Record<ScreeningKey, boolean>>;
export type ScreeningPayload = Record<ScreeningKey, boolean>;

export function isScreeningKey(value: unknown): value is ScreeningKey {
  return screeningQuestions.some(question => question.key === value);
}

export function screeningPayload(draft: ScreeningDraft): ScreeningPayload {
  const answer = (key: ScreeningKey) => {
    const value = draft[key];
    if (typeof value !== 'boolean') throw new FormValidationError('请逐项选择「是」或「否」。');
    return value;
  };
  return { pregnantOrBreastfeeding: answer('pregnantOrBreastfeeding'), eatingDisorderHistory: answer('eatingDisorderHistory'),
    medicalGuidanceRequired: answer('medicalGuidanceRequired'), weightAffectingMedication: answer('weightAffectingMedication'),
    concerningSymptoms: answer('concerningSymptoms') };
}

const statusLabels = { ELIGIBLE: '符合条件', PROFESSIONAL_REVIEW: '建议专业评估', INELIGIBLE: '不适用' } as const;
type ScreeningStatus = keyof typeof statusLabels;

interface ScreeningResult {
  id: string;
  version: number;
  status: ScreeningStatus;
  automaticPlanningAllowed: boolean;
  reasonCodes: string[];
  guidance: string;
  createdAt: string;
}

export function parseScreening(value: unknown): ScreeningResult {
  if (!isRecord(value)) throw invalidResponse();
  const { id, version, status, automaticPlanningAllowed, reasonCodes, guidance, createdAt } = value;
  if (typeof id !== 'string' || !id || typeof version !== 'number' || !Number.isInteger(version) || version < 1
      || (status !== 'ELIGIBLE' && status !== 'PROFESSIONAL_REVIEW' && status !== 'INELIGIBLE')
      || typeof automaticPlanningAllowed !== 'boolean' || !Array.isArray(reasonCodes) || !reasonCodes.every(code => typeof code === 'string')
      || typeof guidance !== 'string' || !guidance.trim() || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) {
    throw invalidResponse();
  }
  return { id, version, status, automaticPlanningAllowed, reasonCodes: reasonCodes, guidance, createdAt };
}

const reasons = new Map([
  ['UNDER_18', '未满 18 周岁'], ['PREGNANCY_OR_BREASTFEEDING', '怀孕或哺乳'], ['EATING_DISORDER_SUPPORT', '进食障碍相关支持'],
  ['MEDICAL_REVIEW', '需要医疗专业指导'], ['WEIGHT_AFFECTING_MEDICATION', '使用可能影响体重的药物'], ['CONCERNING_SYMPTOMS', '有令人担心的症状'],
]);
const guidanceTranslations = new Map([
  ['Automatic planning is available.', '可以使用自动计划。'],
  ['Automatic planning is paused. Consider guidance from a qualified professional.', '自动计划已暂停。可考虑寻求具备资质的专业人员指导。'],
  ['This adult weight-management product is not available for this profile.', '这份档案不适用本成人体重管理服务。'],
]);

export function screeningView(result: ScreeningResult) {
  const { version, status, automaticPlanningAllowed, reasonCodes, guidance, createdAt } = result;
  return { version, statusLabel: statusLabels[status], automaticPlanningAllowed,
    reasons: reasonCodes.map(code => reasons.get(code) ?? code), guidance: guidanceTranslations.get(guidance) ?? guidance,
    createdAt: createdAt.replace('T', ' ').replace(/Z$/, ' UTC') };
}
