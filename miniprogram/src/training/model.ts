import { FormValidationError } from '../ui/form-error';
import { requireTrackingDate } from '../tracking/dates';

export const trainingTypes = [
  { value: 'STRENGTH', label: '力量' }, { value: 'CARDIO', label: '有氧' },
  { value: 'MOBILITY', label: '柔韧/灵活性' }, { value: 'SPORT', label: '运动' }, { value: 'OTHER', label: '其他' },
] as const;
export const intensities = [
  { value: 'LOW', label: '低' }, { value: 'MODERATE', label: '中' }, { value: 'HIGH', label: '高' },
] as const;
export const MAX_TRAINING_MINUTES = 600;

export interface TrainingDraft { localDate: string; trainingType: string; durationMinutes: string; intensity: string }
export interface TrainingPayload {
  readonly localDate: string;
  readonly trainingType: typeof trainingTypes[number]['value'];
  readonly durationMinutes: number;
  readonly intensity: typeof intensities[number]['value'];
}

export const trainingTypeOption = (value: unknown) => trainingTypes.find(option => option.value === value);
export const intensityOption = (value: unknown) => intensities.find(option => option.value === value);
export const validDuration = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_TRAINING_MINUTES;

export function trainingPayload(draft: TrainingDraft, today: string): TrainingPayload {
  requireTrackingDate(draft.localDate, today);
  const type = trainingTypeOption(draft.trainingType);
  if (!type) throw new FormValidationError('请选择训练类型。');
  const minutes = Number(draft.durationMinutes);
  if (!/^\d+$/.test(draft.durationMinutes.trim()) || !validDuration(minutes)) {
    throw new FormValidationError(`训练时长须为 1–${MAX_TRAINING_MINUTES} 分钟的正整数。`);
  }
  const intensity = intensityOption(draft.intensity);
  if (!intensity) throw new FormValidationError('请选择训练强度。');
  return { localDate: draft.localDate, trainingType: type.value, durationMinutes: minutes, intensity: intensity.value };
}
