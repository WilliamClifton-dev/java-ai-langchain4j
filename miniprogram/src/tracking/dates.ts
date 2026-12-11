import { FormValidationError } from '../ui/form-error';
import { shiftDate, zonedToday } from '../nutrition/model';

export function trackingDates(timeZone: string, now?: Date) {
  if (typeof timeZone !== 'string' || !timeZone) return undefined;
  const today = zonedToday(timeZone, now);
  const firstDate = today && shiftDate(today, -90);
  return today && firstDate ? { today, firstDate } : undefined;
}

export function dateInRange(date: string, firstDate: string, today: string) {
  return !!shiftDate(date, 0) && date >= firstDate && date <= today;
}

export function requireTrackingDate(date: string, today: string) {
  const firstDate = shiftDate(today, -90);
  if (!firstDate || !dateInRange(date, firstDate, today)) {
    throw new FormValidationError('请选择资料时区内今天至 90 天前的日期。');
  }
}
