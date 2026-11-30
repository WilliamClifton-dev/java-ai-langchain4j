import { session } from '../auth/runtime';
import { createNutritionApi } from './api';
import { createAttempts } from './attempts';

export const nutrition = createNutritionApi(options => session.request(options));
export const attempts = createAttempts();
session.subscribe(() => { if (session.snapshot().phase !== 'signed-in') attempts.clear(); });
