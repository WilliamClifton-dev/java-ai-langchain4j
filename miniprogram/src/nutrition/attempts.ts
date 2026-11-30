import { MealPayload } from './model';

interface Attempt { owner: string; date: string; key: string; body: MealPayload }

// In-memory only: a lost create response can be retried with the exact same intent after reopening the editor.
export function createAttempts() {
  let sequence = 0;
  const entries = new Map<string, Attempt>();
  const slot = (owner: string, date: string) => `${owner}/${date}`;
  return {
    get(owner: string, date: string) { return entries.get(slot(owner, date)); },
    start(owner: string, date: string, body: MealPayload) {
      const index = slot(owner, date);
      const existing = entries.get(index);
      if (existing) return existing;
      // The idempotency key is an opaque operation identifier, not a credential.
      const key = `mp-${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
      const attempt = { owner, date, key, body };
      entries.set(index, attempt);
      return attempt;
    },
    finish(attempt: Attempt) {
      const index = slot(attempt.owner, attempt.date);
      if (entries.get(index) === attempt) entries.delete(index);
    },
    clear() { entries.clear(); },
  };
}
