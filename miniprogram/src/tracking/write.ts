import { ApiError, invalidResponse, isRecord } from '../api/contract';
import { session } from '../auth/runtime';

export const trackingPath = '/api/v1/tracking';
export function trackingOwner() {
  const state = session.snapshot();
  return state.phase === 'signed-in' && state.profileInitializationRequired === false ? state.userId : undefined;
}

export function uncertainTrackingWrite(error: unknown) {
  if (!(error instanceof ApiError)) return true;
  if (error.status) return error.status === 408 || error.status >= 500;
  return error.code === 'INVALID_RESPONSE' || error.code === 'NETWORK_ERROR';
}

type Dated = { readonly localDate: string };
type Endpoint = 'daily-metrics' | 'nutrition' | 'training';
export interface TrackingAttempt<T extends Dated> {
  readonly owner: string;
  readonly body: Readonly<T>;
  readonly key: string;
  flight?: Promise<void>;
}

let sequence = 0;
export function createTrackingWrites<T extends Dated>(endpoint: Endpoint, validate: (record: Record<string, unknown>, body: Readonly<T>) => void) {
  // Each endpoint has one unresolved intent per session, even if the editor is reopened on another date.
  let pending: TrackingAttempt<T> | undefined;
  session.subscribe(() => { if (pending && trackingOwner() !== pending.owner) pending = undefined; });
  const get = (owner: string) => pending?.owner === owner ? pending : undefined;
  async function send({ body, key }: TrackingAttempt<T>) {
    const { status, data } = await session.request({ path: `${trackingPath}/${endpoint}`, method: 'POST', data: { ...body }, idempotencyKey: key });
    if ((status !== 200 && status !== 201) || !isRecord(data) || data.replayed !== (status === 200) || !isRecord(data.record)
        || data.record.localDate !== body.localDate || typeof data.record.id !== 'string' || !data.record.id) throw invalidResponse();
    validate(data.record, body);
  }
  return {
    get,
    start(owner: string, body: T): TrackingAttempt<T> {
      const active = get(owner);
      if (active) return active;
      const key = `mp-${endpoint}-${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
      return pending = { owner, key, body: { ...body } };
    },
    submit(attempt: TrackingAttempt<T>): Promise<void> {
      const changed = () => new ApiError('SESSION_CHANGED', 'Submission is no longer active');
      if (trackingOwner() !== attempt.owner) return Promise.reject(changed());
      if (attempt.flight) return attempt.flight;
      if (pending !== attempt) return Promise.reject(changed());
      // Join an in-flight write; only an unconfirmed write can be sent again.
      attempt.flight = send(attempt).then(() => {
        if (pending === attempt) pending = undefined;
      }, error => {
        if (uncertainTrackingWrite(error)) attempt.flight = undefined;
        else if (pending === attempt) pending = undefined;
        throw error;
      });
      return attempt.flight;
    },
  };
}
