import { ApiError, invalidResponse } from '../api/contract';
import { ApiResponse, BusinessRequest } from '../api/http';
import { Day, Food, FoodPage, Meal, MealPayload, ProfilePayload } from './model';
import { parseScreening, ScreeningPayload } from './screening';

type Request = <T>(options: BusinessRequest) => Promise<ApiResponse<T>>;

const profilePath = '/api/v1/profile';
const screeningsPath = `${profilePath}/screenings`;
const mealsPath = (date: string) => `/api/v1/tracking/days/${date}/meals`;
const foodPath = '/api/v1/foods';

export function createNutritionApi(request: Request) {
  return {
    async profile() { return (await request<ProfilePayload>({ path: profilePath })).data; },
    async saveProfile(body: ProfilePayload) { await request({ path: profilePath, method: 'PUT', data: { ...body } }); },
    async currentScreening() {
      try {
        const { status, data } = await request({ path: `${screeningsPath}/current` });
        if (status !== 200) throw invalidResponse();
        return parseScreening(data);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404 && error.code === 'PROFILE_NOT_FOUND') return null;
        throw error;
      }
    },
    async submitScreening(body: ScreeningPayload) {
      const { status, data } = await request({ path: screeningsPath, method: 'POST', data: { ...body } });
      if (status !== 201) throw invalidResponse();
      return parseScreening(data);
    },
    async day(date: string) { return (await request<Day>({ path: mealsPath(date) })).data; },
    async findFoods(keyword: string, page: number) { return (await request<FoodPage>({ path: foodPath, query: { keyword, page, pageSize: 20 } })).data; },
    async food(id: string) { return (await request<Food>({ path: `${foodPath}/${id}` })).data; },
    createMeal(date: string, body: MealPayload, key: string) {
      return request<{ mealId: string; meal: Meal | null; replayed: boolean }>({ path: mealsPath(date), method: 'POST', data: { ...body }, idempotencyKey: key });
    },
    updateMeal(date: string, id: string, body: MealPayload, tag: string) {
      return request<Meal>({ path: `${mealsPath(date)}/${id}`, method: 'PUT', data: { ...body }, ifMatch: tag });
    },
    deleteMeal(date: string, id: string, tag: string) { return request<void>({ path: `${mealsPath(date)}/${id}`, method: 'DELETE', ifMatch: tag }); },
  };
}
