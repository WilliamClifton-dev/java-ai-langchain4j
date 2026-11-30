import { session } from '../auth/runtime';
import { createReviewApi } from './api';

export const reviews = createReviewApi(options => session.request(options));
