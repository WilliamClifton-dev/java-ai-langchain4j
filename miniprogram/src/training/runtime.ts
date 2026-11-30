import { invalidResponse, isRecord } from '../api/contract';
import { createTrackingWrites } from '../tracking/write';
import { TrainingPayload, intensityOption, trainingTypeOption, validDuration } from './model';

function readRecord(value: unknown, date: string) {
  if (!isRecord(value) || value.localDate !== date || typeof value.id !== 'string' || !value.id || !validDuration(value.durationMinutes)) {
    throw invalidResponse();
  }
  const type = trainingTypeOption(value.trainingType);
  const intensity = intensityOption(value.intensity);
  if (!type || !intensity) throw invalidResponse();
  return { id: value.id, durationMinutes: value.durationMinutes, type, intensity };
}

export function readTrainingSummary(data: Record<string, unknown>, date: string) {
  if (typeof data.trainingMinutes !== 'number'
      || !Number.isSafeInteger(data.trainingMinutes) || data.trainingMinutes < 0 || !Array.isArray(data.trainingSessions)) {
    throw invalidResponse();
  }
  return {
    trainingMinutes: data.trainingMinutes,
    // The backend orders sessions by creation time and ID; do not re-sort on the device.
    trainingRows: data.trainingSessions.map(value => {
      const { id, type, durationMinutes, intensity } = readRecord(value, date);
      return { id, title: type.label, durationMinutes, intensity: intensity.label };
    }),
  };
}

export const trainingWrites = createTrackingWrites<TrainingPayload>('training', (value, body) => {
  const record = readRecord(value, body.localDate);
  if (record.type.value !== body.trainingType || record.durationMinutes !== body.durationMinutes || record.intensity.value !== body.intensity) {
    throw invalidResponse();
  }
});
