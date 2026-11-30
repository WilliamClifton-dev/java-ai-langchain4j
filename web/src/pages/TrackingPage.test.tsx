import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { TrackingPage } from './TrackingPage';
import { api, resetCsrfTokenForTests } from '../api/http';
import type { Food, Meal, MealDay, MealInput, NutritionSource } from '../api/domain';
import { dayKey, mealsKey, parsePortion, trackingDateRange } from '../tracking/mealSupport';

const oats: Food = { id: 'oats', name: '示例燕麦', brand: '示例品牌', category: null, basisUnit: 'G', basisQuantity: 100,
  caloriesKcal: 400, proteinG: 12, carbohydrateG: 60, fatG: 8, fiberG: null, sodiumMg: null, source: null, notes: null,
  active: true, createdAt: '', updatedAt: '' };
const milk: Food = { ...oats, id: 'milk', name: '示例牛奶', brand: null, basisUnit: 'ML', caloriesKcal: 60 };
const subtotal = { energyKcal: 41, proteinG: 1.5, carbohydrateG: 6, fatG: 0.8, fiberG: null, sodiumMg: null };
const first: Meal = { id: 'meal-1', localDate: '', mealType: 'BREAKFAST', localTime: '08:00:00', version: 3, createdAt: '', updatedAt: '',
  subtotal, items: [{ id: 'item-1', foodId: oats.id, amount: 10, unit: 'G', snapshot: { ...oats, name: '旧燕麦快照', calculationVersion: 1 }, contribution: subtotal },
    { id: 'item-2', foodId: 'original-milk', amount: 20, unit: 'ML', snapshot: { ...milk, name: '旧牛奶快照', calculationVersion: 1 }, contribution: subtotal }] };

function json(body: unknown, status = 200, headers?: HeadersInit) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}
const failure = (status: number, code: string, message = '请求失败') => json({ error: { code, message } }, status);
const nutrition = { localDate: '', energyKcal: 123, proteinG: 10, carbohydrateG: 15, fatG: 2 } as MealDay['nutrition'];
const day = (nutritionSource: NutritionSource, meals: Meal[] = []) => ({ nutritionSource, meals, nutrition: nutritionSource === 'NONE' ? null : nutrition,
  mealTotals: nutritionSource === 'MEALS' ? { ...subtotal, sodiumMg: 39 } : null });

function mockServer(initial = day('NONE')) {
  const state = { day: initial };
  type Handler = (path: string, init: RequestInit) => Response | Promise<Response> | undefined;
  const override = vi.fn<Handler>(() => undefined);
  const fetch = vi.fn(async (path: string, init: RequestInit = {}) => {
    const response = override(path, init);
    if (response) return response;
    if (path === '/api/v1/profile') return json({ timeZone: 'UTC' });
    if (path === '/api/v1/auth/csrf') return json({ headerName: 'X-XSRF-TOKEN', token: 'csrf-test' });
    if (path.endsWith('/meals') && !init.method) return json(state.day);
    if (path.startsWith('/api/v1/tracking/days/') && !init.method) return json({ metric: null, trainingMinutes: 0, trainingSessions: [] });
    if (path.startsWith('/api/v1/foods?')) {
      const keyword = new URL(path, 'http://local.test').searchParams.get('keyword');
      const items = [oats, milk].filter((food) => !keyword || food.name.includes(keyword));
      return json({ items, page: 0, pageSize: 8, totalItems: items.length });
    }
    if (path === '/api/v1/foods/oats') return json(oats);
    if (path === '/api/v1/foods/milk') return json(milk);
    throw new Error(`Unexpected request: ${init.method ?? 'GET'} ${path}`);
  });
  vi.stubGlobal('fetch', fetch);
  const writes = () => fetch.mock.calls.filter(([, init]) => ['POST', 'PUT', 'DELETE'].includes(init?.method ?? ''));
  return { state, fetch, override, writes };
}

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  render(<MemoryRouter><QueryClientProvider client={client}><TrackingPage /></QueryClientProvider></MemoryRouter>);
  return client;
}
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const ready = async () => await waitFor(() => expect(button('添加餐次')).toBeEnabled());
const dateField = () => screen.getByLabelText(/^记录日期/) as HTMLInputElement;
const add = async () => { await ready(); click('添加餐次'); };
async function select(food: Food, index = 0) {
  const item = within(screen.getByRole('region', { name: `第 ${index + 1} 个餐项` }));
  fireEvent.click(item.getByRole('button', { name: /选择食品|更换食品/ }));
  fireEvent.click(await item.findByRole('button', { name: new RegExp(food.name) }));
  expect(await item.findByLabelText(`第 ${index + 1} 项摄入量（${food.basisUnit === 'G' ? 'g' : 'ml'}）`)).toBeEnabled();
}

function assertWrite(call: [string, RequestInit?], method: string, match?: string) {
  const [path, init] = call;
  expect(path).toContain(`/tracking/days/${dateField().value}/meals`);
  expect(init).toMatchObject({ method, credentials: 'include' });
  const headers = new Headers(init?.headers);
  expect(headers.get('X-XSRF-TOKEN')).toBe('csrf-test');
  if (match) expect(headers.get('If-Match')).toBe(match);
  return { headers, body: init?.body ? JSON.parse(String(init.body)) as MealInput : undefined };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetCsrfTokenForTests(); });

it('offers both entry methods for NONE, without recording a zero', async () => {
  mockServer(); open(); await ready();
  expect(button('保存营养汇总')).toBeEnabled();
  expect(screen.getByText('尚无营养记录')).toBeInTheDocument();
  expect(screen.queryByText('0 kcal')).not.toBeInTheDocument();
  click('添加餐次');
  expect(button('保存营养汇总')).toBeEnabled();
});

it('shows MANUAL totals without faking a meal and blocks meal creation', async () => {
  mockServer(day('MANUAL')); open();
  expect(await screen.findByText('全天手动营养汇总')).toBeInTheDocument();
  expect(screen.getByText('123 kcal')).toBeInTheDocument();
  expect(button('添加餐次')).toBeDisabled();
  expect(button('保存营养汇总')).toBeDisabled();
  expect(screen.queryByRole('article')).not.toBeInTheDocument();
});

it('groups multiple same-type meals, honors server totals and does not treat unknown nutrients as zero', async () => {
  const { state } = mockServer(day('MEALS', [first])); open();
  await screen.findByText(/不一定代表全天完整摄入/);
  expect(button('保存营养汇总')).toBeDisabled();
  const daily = within(screen.getByRole('region', { name: '每日营养概览' }));
  expect(daily.getByText('123 kcal')).toBeInTheDocument();
  expect(daily.getByText('39 mg')).toBeInTheDocument();
  expect(daily.queryByText('纤维')).not.toBeInTheDocument();
  expect(screen.queryByText('0 mg')).not.toBeInTheDocument();
  state.day = day('MEALS', [first, { ...first, id: 'meal-2', localTime: '10:00:00' }]);
  const clientDate = dateField().value;
  fill(/^记录日期/, dateField().min);
  await screen.findByRole('article', { name: '早餐 10:00:00' });
  expect(within(screen.getByRole('region', { name: '早餐餐次' })).getAllByRole('article')).toHaveLength(2);
  expect(dateField().value).not.toBe(clientDate);
});

it('uses the profile calendar and isolates date data even if a prior request finishes late', async () => {
  const { override, fetch } = mockServer(day('MEALS', [first]));
  const today = trackingDateRange('UTC')!.max;
  let resolveOld!: (value: Response) => void;
  override.mockImplementation((path) => path.endsWith(`${today}/meals`)
    ? new Promise((resolve) => { resolveOld = resolve; }) : path.endsWith('/meals') ? json(day('NONE')) : undefined);
  open();
  await waitFor(() => expect(resolveOld).toBeTypeOf('function'));
  fill(/^记录日期/, dateField().min);
  await ready();
  resolveOld(json(day('MEALS', [first])));
  expect(fetch.mock.calls.find(([path]) => path.endsWith(`${today}/meals`))?.[1]?.signal?.aborted).toBe(true);
  expect(screen.getByText('尚无营养记录')).toBeInTheDocument();
  expect(screen.queryByText(/旧燕麦快照/)).not.toBeInTheDocument();
  expect(trackingDateRange('UTC+08:00', new Date('2026-11-19T22:00:00Z'))?.max).toBe('2026-11-20');
  expect(trackingDateRange('America/Denver', new Date('2026-11-20T01:00:00Z'))).toEqual({ max: '2026-11-19', min: '2026-08-21' });
});

it('debounces public food search, handles empty results and rejects a food removed before selection', async () => {
  const { fetch, override } = mockServer(); open(); await add(); click('选择食品');
  await screen.findByRole('button', { name: /示例燕麦/ });
  fill('搜索食品', '无'); fill('搜索食品', '无匹配');
  const searches = () => fetch.mock.calls.map(([path]) => new URL(path, 'http://local.test')).filter((url) => url.pathname === '/api/v1/foods');
  expect(searches()).toHaveLength(1);
  expect(await screen.findByText('未找到符合条件的食品。')).toBeInTheDocument();
  expect(searches().map((url) => url.searchParams.get('keyword'))).toEqual([null, '无匹配']);
  override.mockImplementation((path) => path === '/api/v1/foods/oats' ? failure(404, 'FOOD_NOT_FOUND') : undefined);
  fill('搜索食品', '燕麦'); fireEvent.click(await screen.findByRole('button', { name: /示例燕麦/ }));
  expect(await screen.findByText(/已停用或不存在/)).toBeInTheDocument();
  expect(screen.getByLabelText('第 1 项摄入量')).toBeDisabled();
  expect(fetch.mock.calls.every(([path]) => !path.includes('/admin/'))).toBe(true);
});

it('validates portions and at least one food; creates multiple foods with locked units and authoritative totals', async () => {
  const { state, override, writes, fetch } = mockServer();
  override.mockImplementation((path, init) => {
    if (!path.endsWith('/meals') || init.method !== 'POST') return;
    state.day = day('MEALS', [first]);
    return json({ mealId: first.id, meal: first, replayed: false }, 201, { ETag: '"3"' });
  });
  const client = open();
  const unrelated = dayKey('2000-01-01'); client.setQueryData(unrelated, {});
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  await add();
  expect(button('移除餐项')).toBeDisabled(); click('保存餐次');
  expect(screen.getByText('请选择食品。')).toBeInTheDocument();
  await select(oats); fill(/第 1 项摄入量/, '10.0001'); click('保存餐次');
  expect(screen.getByText(/最多三位小数/)).toBeInTheDocument();
  expect(writes()).toHaveLength(0);
  fill(/第 1 项摄入量/, '10'); click('添加食品'); await select(milk, 1); fill(/第 2 项摄入量/, '20.125');
  expect(screen.getAllByText(/营养预估/)).toHaveLength(2);
  click('保存餐次'); await screen.findByText('餐次已保存。');
  const { body, headers } = assertWrite(writes()[0], 'POST');
  expect(headers.get('Idempotency-Key')).toBeTruthy();
  expect(body).toEqual({ mealType: 'BREAKFAST', localTime: null, items: [{ foodId: 'oats', amount: 10, unit: 'G' }, { foodId: 'milk', amount: 20.125, unit: 'ML' }] });
  expect(screen.queryByText(/营养预估/)).not.toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: '每日营养概览' })).getByText('123 kcal')).toBeInTheDocument();
  expect(invalidate).toHaveBeenCalledWith({ queryKey: dayKey(dateField().value), exact: true });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: mealsKey(dateField().value), exact: true });
  expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false);
  for (const id of ['oats', 'milk']) expect(fetch.mock.calls.filter(([path]) => path === `/api/v1/foods/${id}`)).toHaveLength(2);
});

it('keeps draft on 422/5xx, reuses the exact retry key, and generates a new key for the next operation', async () => {
  const { override, writes } = mockServer();
  let attempt = 0;
  override.mockImplementation((path, init) => {
    if (!path.endsWith('/meals') || init.method !== 'POST') return;
    return [failure(422, 'VALIDATION', '营养值超过上限'), failure(503, 'SERVICE_UNAVAILABLE'),
      json({ meal: first }, 201), json({ meal: first }, 201)][attempt++];
  });
  open(); await add(); await select(oats); fill(/第 1 项摄入量/, '15');
  click('保存餐次'); expect(await screen.findByText('营养值超过上限')).toBeInTheDocument();
  expect(screen.getByLabelText(/第 1 项摄入量/)).toHaveValue('15');
  click('保存餐次'); expect(await screen.findByText(/服务暂时不可用/)).toBeInTheDocument();
  click('保存餐次'); await screen.findByText('餐次已保存。');
  await add(); await select(oats); fill(/第 1 项摄入量/, '15'); click('保存餐次'); await screen.findByText('餐次已保存。');
  const keys = writes().map((call) => assertWrite(call, 'POST').headers.get('Idempotency-Key'));
  expect(keys).toHaveLength(4);
  expect(keys.slice(0, 3)).toEqual([keys[0], keys[0], keys[0]]);
  expect(keys[3]).not.toBe(keys[0]);
});

it('uses If-Match, preserves untouched snapshots, and sends a new food ID only for replacement', async () => {
  const { override, writes, state } = mockServer(day('MEALS', [first]));
  override.mockImplementation((path, init) => {
    if (!path.endsWith('/meal-1') || init.method !== 'PUT') return;
    const updated = { ...first, version: 4, mealType: 'LUNCH' as const };
    state.day = day('MEALS', [updated]); return json(updated, 200, { ETag: '"4"' });
  });
  open(); await ready(); click('编辑餐次'); fill('餐次类型', 'LUNCH'); fill(/第 1 项摄入量/, '22');
  await select(milk, 1); fill(/第 2 项摄入量/, '31'); click('保存餐次');
  await screen.findByRole('article', { name: '午餐 08:00:00' });
  expect(assertWrite(writes()[0], 'PUT', '"3"').body?.items).toEqual([
    { itemId: 'item-1', amount: 22, unit: 'G' }, { itemId: 'item-2', foodId: 'milk', amount: 31, unit: 'ML' },
  ]);
});

it.each([[412, '餐次已被其他操作修改'], [404, '这条记录已不存在']])('recovers from %s without overwriting or auto-retrying', async (status, message) => {
  const { override, writes, state } = mockServer(day('MEALS', [first]));
  override.mockImplementation((path, init) => {
    if (init.method === 'PUT' && path.endsWith('/meal-1')) {
      state.day = status === 412 ? day('MEALS', [{ ...first, version: 9, localTime: '09:15:00' }]) : day('NONE');
      return failure(status, 'CONFLICT');
    }
  });
  open(); await ready(); click('编辑餐次'); click('保存餐次');
  await screen.findByText(new RegExp(message));
  expect(screen.queryByRole('form', { name: '编辑餐次' })).not.toBeInTheDocument();
  await (status === 412 ? screen.findByRole('article', { name: '早餐 09:15:00' }) : screen.findByText('尚无营养记录'));
  expect(writes()).toHaveLength(1);
});

it('confirms deletion, uses the latest version, invalidates both date keys and returns to NONE for the last meal', async () => {
  const { state, writes, override } = mockServer(day('MEALS', [first]));
  override.mockImplementation((_, init) => {
    if (init.method !== 'DELETE') return;
    state.day = day('NONE'); return new Response(null, { status: 204 });
  });
  const client = open(); const invalidate = vi.spyOn(client, 'invalidateQueries');
  await ready(); click('删除餐次'); expect(screen.getByText(/整个餐次及其所有餐项/)).toBeInTheDocument();
  expect(writes()).toHaveLength(0); click('确认删除');
  await screen.findByText('餐次已删除。');
  assertWrite(writes()[0], 'DELETE', '"3"');
  expect(screen.getByText('尚无营养记录')).toBeInTheDocument();
  expect(button('保存营养汇总')).toBeEnabled();
  expect(invalidate).toHaveBeenCalledTimes(2);
});

it('reconciles a source conflict with the server without losing the draft', async () => {
  const { state, override } = mockServer();
  override.mockImplementation((path, init) => {
    if (!path.endsWith('/meals') || init.method !== 'POST') return;
    state.day = day('MANUAL'); return failure(409, 'MEAL_NUTRITION_SOURCE_CONFLICT');
  });
  open(); await add(); await select(oats); fill(/第 1 项摄入量/, '30'); click('保存餐次');
  expect(await screen.findByText(/记录方式已变化/)).toBeInTheDocument();
  expect(screen.getByLabelText(/第 1 项摄入量/)).toHaveValue('30');
  expect(button('保存餐次')).toBeDisabled(); expect(button('添加餐次')).toBeDisabled();
});

it('shows a 403, bounds automatic CSRF recovery, and allows reloading after an expired session', async () => {
  const { override, writes } = mockServer();
  override.mockImplementation((path, init) => path.endsWith('/meals') && init.method === 'POST' ? failure(403, 'INVALID_CSRF_TOKEN') : undefined);
  open(); await add(); await select(oats); fill(/第 1 项摄入量/, '30'); click('保存餐次');
  expect(await screen.findByText(/请求被拒绝/)).toBeInTheDocument();
  expect(writes()).toHaveLength(2);
  expect(new Headers(writes()[0][1]?.headers).get('Idempotency-Key')).toBe(new Headers(writes()[1][1]?.headers).get('Idempotency-Key'));
  override.mockImplementation((path) => path.endsWith('/meals') || path.endsWith('/auth/refresh') ? failure(401, 'UNAUTHENTICATED') : undefined);
  fill(/^记录日期/, dateField().min);
  expect(await screen.findByText(/登录已失效/)).toBeInTheDocument();
  expect(button('重试读取饮食')).toBeEnabled();
});

it('preserves body and training writes, and sends legacy nutrition only on a NONE day', async () => {
  const { state, override, writes } = mockServer();
  override.mockImplementation((path, init) => {
    if (init.method !== 'POST') return;
    if (path.endsWith('/nutrition')) state.day = day('MANUAL');
    return json({ replayed: false }, 201);
  });
  open(); await ready();
  fill('体重（kg）', '65'); click('保存身体与活动记录');
  await screen.findByText('记录已保存'); click('添加训练记录');
  await waitFor(() => expect(screen.getAllByText('记录已保存')).toHaveLength(2));
  for (const [label, value] of [['能量（kcal）', '600'], ['蛋白质（g）', '20'], ['碳水（g）', '80'], ['脂肪（g）', '20']]) fill(label, value);
  click('保存营养汇总'); await screen.findByText('全天手动营养汇总');
  expect(writes().map(([path]) => path)).toEqual(['/api/v1/tracking/daily-metrics', '/api/v1/tracking/training', '/api/v1/tracking/nutrition']);
  expect(writes().every(([, init]) => JSON.parse(String(init?.body)).localDate === dateField().value)).toBe(true);
  expect(button('保存营养汇总')).toBeDisabled();
});

it('does not round invalid portions and preserves real write response ETags', async () => {
  expect(['-1', '0', '5000.001', '1e2', '0.0009', ''].map(parsePortion)).toEqual(Array(6).fill(undefined));
  expect(['0.001', '5000', '.225'].map(parsePortion)).toEqual([0.001, 5000, 0.225]);
  const { override } = mockServer();
  override.mockImplementation((_, init) => init.method === 'PUT' ? json(first, 200, { ETag: '"9"' }) : undefined);
  await expect(api.updateMeal('2026-11-20', first, { items: [], mealType: 'OTHER', localTime: null })).resolves.toEqual({ data: first, etag: '"9"' });
});

it('paginates public results and resets to page zero for a new keyword', async () => {
  const { override, fetch } = mockServer();
  override.mockImplementation((path) => {
    if (!path.startsWith('/api/v1/foods?')) return;
    const params = new URL(path, 'http://local.test').searchParams;
    const page = Number(params.get('page'));
    if (params.has('keyword')) return json({ items: [oats], page, pageSize: 8, totalItems: 1 });
    return json({ items: [page === 0 ? oats : milk], page, pageSize: 8, totalItems: 9 });
  });
  open(); await add(); click('选择食品'); await screen.findByRole('button', { name: /示例燕麦/ });
  click('下一页'); await screen.findByRole('button', { name: /示例牛奶/ });
  expect(button('下一页')).toBeDisabled();
  fill('搜索食品', '燕麦'); await screen.findByRole('button', { name: /示例燕麦/ });
  const parameters = fetch.mock.calls.filter(([path]) => path.startsWith('/api/v1/foods?'))
    .map(([path]) => Object.fromEntries(new URL(path, 'http://local.test').searchParams));
  expect(parameters).toEqual([{ page: '0', pageSize: '8' }, { page: '1', pageSize: '8' }, { page: '0', pageSize: '8', keyword: '燕麦' }]);
});

it('rechecks an unavailable food at submission time and never posts it as a new item', async () => {
  const { override, writes } = mockServer();
  open(); await add(); await select(oats); fill(/第 1 项摄入量/, '22.75');
  override.mockImplementation((path) => path === '/api/v1/foods/oats' ? failure(404, 'FOOD_NOT_FOUND') : undefined);
  click('保存餐次');
  expect(await screen.findByText('食品已停用或不存在，请重新选择。')).toBeInTheDocument();
  expect(screen.getByLabelText(/第 1 项摄入量/)).toHaveValue('22.75');
  expect(writes()).toHaveLength(0);
});

it('reports an idempotency conflict without creating a new key or automatically posting again', async () => {
  const { override, writes } = mockServer();
  override.mockImplementation((path, init) => path.endsWith('/meals') && init.method === 'POST' ? failure(409, 'TRACKING_IDEMPOTENCY_CONFLICT') : undefined);
  open(); await add(); await select(oats); fill(/第 1 项摄入量/, '22');
  click('保存餐次'); await screen.findByText(/已记录的请求冲突/);
  expect(writes()).toHaveLength(1);
  await waitFor(() => expect(button('保存餐次')).toBeEnabled()); click('保存餐次');
  await screen.findByText(/已记录的请求冲突/);
  expect(writes()).toHaveLength(2);
  expect(assertWrite(writes()[0], 'POST').headers.get('Idempotency-Key')).toBe(assertWrite(writes()[1], 'POST').headers.get('Idempotency-Key'));
});

it('invalidates only the original date if a save finishes after the user changes dates', async () => {
  const { override } = mockServer();
  let finish!: (response: Response) => void;
  override.mockImplementation((path, init) => path.endsWith('/meals') && init.method === 'POST'
    ? new Promise((resolve) => { finish = resolve; }) : undefined);
  const client = open(); const invalidate = vi.spyOn(client, 'invalidateQueries');
  await add(); const original = dateField().value; const other = dateField().min;
  await select(oats); fill(/第 1 项摄入量/, '22'); click('保存餐次');
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  fill(/^记录日期/, other); await ready();
  finish(json({ mealId: first.id, meal: first, replayed: false }, 201));
  await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: dayKey(original), exact: true });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: mealsKey(original), exact: true });
  expect(screen.queryByText('餐次已保存。')).not.toBeInTheDocument();
  expect(screen.getByText('尚无营养记录')).toBeInTheDocument();
});
