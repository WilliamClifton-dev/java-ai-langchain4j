import { COACH_PATHS, invalidResponse } from '../api/contract';
import { ApiResponse, BusinessRequest } from '../api/http';
import { CoachInput, coachRequest, parseCoachCapabilities, parseCoachReply } from './model';

type Request = (options: BusinessRequest) => Promise<ApiResponse<unknown>>;

export function createCoachApi(request: Request) {
  return {
    async capabilities() {
      const { status, data } = await request({ path: COACH_PATHS.capabilities });
      if (status !== 200) throw invalidResponse();
      return parseCoachCapabilities(data);
    },
    async send(input: CoachInput) {
      const body = coachRequest(input);
      const { status, data } = await request({ path: COACH_PATHS.messages, method: 'POST', data: { ...body } });
      if (status !== 200) throw invalidResponse();
      return parseCoachReply(data, body);
    },
  };
}
