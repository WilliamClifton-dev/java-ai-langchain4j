import { ApiError, invalidResponse } from '../api/contract';
import { ApiResponse, BusinessRequest } from '../api/http';
import { Goal, parseVersion, PlanVersion } from './model';

type Request = <T>(options: BusinessRequest) => Promise<ApiResponse<T>>;
type VersionRef = Pick<PlanVersion, 'planId' | 'id' | 'goal'>;
const plans = '/api/v1/plans';
const versionPath = ({ planId, id }: VersionRef) => `${plans}/${encodeURIComponent(planId)}/versions/${encodeURIComponent(id)}`;

export function createPlanApi(request: Request) {
  const version = async (options: BusinessRequest, status: number, ref?: VersionRef) => {
    const response = await request(options);
    if (response.status !== status) throw invalidResponse();
    const plan = parseVersion(response.data);
    if (ref && (ref.id !== plan.id || ref.planId !== plan.planId || ref.goal !== plan.goal)) throw invalidResponse();
    return plan;
  };
  return {
    async draft(goal: Goal, idempotencyKey: string) {
      const plan = await version({ path: `${plans}/drafts`, method: 'POST', data: { goal }, idempotencyKey }, 201);
      if (plan.goal !== goal) throw invalidResponse();
      return plan;
    },
    detail(ref: VersionRef) {
      return version({ path: versionPath(ref) }, 200, ref);
    },
    async transition(ref: VersionRef, operation: 'validation' | 'confirmation') {
      const plan = await version({ path: `${versionPath(ref)}/${operation}`, method: 'POST' }, 200, ref);
      if (plan.status !== (operation === 'validation' ? 'VALIDATED' : 'CONFIRMED')) throw invalidResponse();
      return plan;
    },
    async activate(ref: VersionRef, idempotencyKey: string) {
      const plan = await version({ path: `${versionPath(ref)}/activation`, method: 'POST', idempotencyKey }, 200, ref);
      if (plan.status !== 'ACTIVE' && plan.status !== 'REPLACED') throw invalidResponse();
      return plan;
    },
  };
}

// The server uses guarded (not idempotency-keyed) validation and confirmation.
// After a lost response or state conflict, recover by reading the same owned version.
export const transitionMayHaveRun = (error: unknown) => error instanceof ApiError && error.code === 'INVALID_PLAN_TRANSITION';
