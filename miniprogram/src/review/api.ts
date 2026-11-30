import { ApiError, invalidResponse, isRecord } from '../api/contract';
import { ApiResponse, BusinessRequest } from '../api/http';
import { isReviewId, parseActivePlan, parseWeeklyReview } from './model';

type Request = <T>(options: BusinessRequest) => Promise<ApiResponse<T>>;
const planPath = '/api/v1/plans/active';
const reviewPath = '/api/v1/tracking/weekly-reviews';

export function createReviewApi(request: Request) {
  return {
    async activePlan() {
      try {
        const { status, data } = await request({ path: planPath });
        if (status !== 200) throw invalidResponse();
        return parseActivePlan(data);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404 && error.code === 'PLAN_VERSION_NOT_FOUND') return null;
        throw error;
      }
    },
    async generate(windowEnd: string) {
      const { status, data } = await request({ path: reviewPath, method: 'POST', data: { windowEnd } });
      if ((status !== 200 && status !== 201) || !isRecord(data) || data.replayed !== (status === 200)) throw invalidResponse();
      const review = parseWeeklyReview(data.review);
      if (review.windowEnd !== windowEnd) throw invalidResponse();
      return { review, replayed: data.replayed };
    },
    async detail(reviewId: string) {
      if (!isReviewId(reviewId)) throw new ApiError('INVALID_WEEKLY_REVIEW_ID', 'Invalid review ID');
      const { status, data } = await request({ path: `${reviewPath}/${reviewId}` });
      if (status !== 200) throw invalidResponse();
      const review = parseWeeklyReview(data);
      if (review.id !== reviewId) throw invalidResponse();
      return review;
    },
  };
}
