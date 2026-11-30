import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../App';
import type { Food, FoodInput } from '../api/domain';
import { resetCsrfTokenForTests } from '../api/http';

const route = '/admin/foods';
const endpoint = '/api/v1/admin/foods';
const session = { user: { id: 'test-user', email: 'food-admin@example.test' }, accessExpiresAt: '2031-01-01T00:00:00Z' };
const baseFood: Food = {
  id: 'd9a0f45d-cfd7-4a38-86c8-a1d905cc88aa', name: '燕麦', brand: '谷物品牌', category: '谷物', basisQuantity: 100,
  basisUnit: 'G', caloriesKcal: 370, proteinG: 13, carbohydrateG: 60, fatG: 7, fiberG: null, sodiumMg: null,
  source: null, notes: null, active: true, createdAt: '2030-01-01T00:00:00Z', updatedAt: '2030-01-01T00:00:00Z',
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
function failure(status: number, code: string, message: string, details: Record<string, string> = {}) {
  return json({ error: { code, message, details } }, status);
}

function server({ authenticated = true, admin = true, items = [baseFood] }: {
  authenticated?: boolean; admin?: boolean; items?: Food[];
} = {}) {
  const state = {
    authenticated, admin, items: [...items], refreshable: false, expireNextList: false,
    listFailure: false, writeFailure: undefined as (() => Response) | undefined,
  };
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const url = new URL(path, 'http://localhost');
    const method = init?.method ?? 'GET';
    if (url.pathname === '/api/v1/auth/session') {
      return state.authenticated ? json(session) : failure(401, 'UNAUTHENTICATED', '请登录');
    }
    if (url.pathname === '/api/v1/auth/csrf') return json({ headerName: 'X-XSRF-TOKEN', token: 'csrf-test-token' });
    if (url.pathname === '/api/v1/auth/refresh') {
      return state.refreshable ? json(session) : failure(401, 'INVALID_REFRESH_TOKEN', '会话已失效');
    }
    if (url.pathname === '/api/v1/auth/login') {
      state.authenticated = true;
      return json(session);
    }
    if (url.pathname.startsWith(endpoint)) {
      if (state.expireNextList && method === 'GET') {
        state.expireNextList = false;
        return failure(401, 'UNAUTHENTICATED', '会话已过期');
      }
      if (!state.admin) return failure(403, 'FORBIDDEN', 'Access is forbidden');
      if (method === 'GET') {
        if (state.listFailure) return failure(503, 'UNAVAILABLE', '目录暂不可用');
        const { searchParams } = url;
        const page = Number(searchParams.get('page'));
        const pageSize = Number(searchParams.get('pageSize'));
        const keyword = searchParams.get('keyword') ?? '';
        const active = searchParams.get('active');
        const filtered = state.items.filter((item) => item.name.includes(keyword) && (active === null || String(item.active) === active));
        return json({ items: filtered.slice(page * pageSize, (page + 1) * pageSize), page, pageSize, totalItems: filtered.length });
      }
      if (state.writeFailure) return state.writeFailure();
      const body = JSON.parse(String(init?.body)) as FoodInput & { active: boolean };
      if (method === 'POST') {
        const food = { ...baseFood, ...body, id: 'created-food', active: true };
        state.items = [food, ...state.items];
        return json(food, 201);
      }
      const id = url.pathname.split('/')[5];
      const existing = state.items.find((food) => food.id === id)!;
      const next = url.pathname.endsWith('/status') ? { ...existing, active: body.active } : { ...existing, ...body };
      state.items = state.items.map((food) => food.id === id ? next : food);
      return json(next);
    }
    return failure(404, 'NOT_FOUND', '无数据');
  });
  vi.stubGlobal('fetch', fetch);
  return { state, fetch, lists: () => fetch.mock.calls.filter(([path]) => path.startsWith(`${endpoint}?`)) };
}

function openAdmin() {
  window.history.replaceState({}, '', route);
  return render(<App />);
}

async function clickRowAction(name: string) {
  const button = await screen.findByRole('button', { name });
  await userEvent.click(button);
}

async function fillCreate() {
  const editor = within(await screen.findByRole('form', { name: '新增食物' }));
  fireEvent.change(editor.getByLabelText('食物名称'), { target: { value: '无糖豆浆' } });
  fireEvent.change(editor.getByLabelText('基准单位'), { target: { value: 'ML' } });
  for (const [label, value] of [['热量（kcal）', '31.125'], ['蛋白质（g）', '3.1'], ['碳水化合物（g）', '0'], ['脂肪（g）', '.9']]) {
    fireEvent.change(editor.getByLabelText(label), { target: { value } });
  }
  return editor;
}

describe('food administration', () => {
  afterEach(() => {
    cleanup();
    resetCsrfTokenForTests();
    vi.unstubAllGlobals();
  });

  it('redirects an anonymous visitor to the existing login and returns there after login', async () => {
    const { fetch, lists } = server({ authenticated: false });
    openAdmin();
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(lists()).toHaveLength(0);
    const loginResponse = await screen.findByRole('button', { name: '登录' });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('邮箱'), session.user.email);
    await user.type(screen.getByLabelText('密码'), 'local testing password');
    await user.click(loginResponse);
    expect(await screen.findByRole('rowheader', { name: '燕麦' })).toBeVisible();
    expect(window.location.pathname).toBe(route);
    expect(fetch.mock.calls.some(([path]) => path === '/api/v1/auth/login')).toBe(true);
  });

  it('uses server authorization rather than browser state and lets ordinary users go back', async () => {
    const { lists } = server({ admin: false });
    openAdmin();
    expect(await screen.findByRole('heading', { name: '无管理权限' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '新增食物' })).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(lists()).toHaveLength(1);
    await userEvent.click(screen.getByRole('link', { name: '返回用户端' }));
    expect(await screen.findByRole('navigation', { name: '主要导航' })).toBeVisible();
  });

  it('restores the session, probes again on reload, and does not trust cached access on re-entry', async () => {
    const { fetch, state, lists } = server();
    const first = openAdmin();
    expect(await screen.findByRole('rowheader', { name: '燕麦' })).toBeVisible();
    first.unmount();
    const second = openAdmin();
    expect(await screen.findByRole('rowheader', { name: '燕麦' })).toBeVisible();
    expect(fetch.mock.calls.filter(([p]) => p === '/api/v1/auth/session')).toHaveLength(2);
    expect(lists()).toHaveLength(2);
    await userEvent.click(screen.getByRole('link', { name: '返回用户端' }));
    state.admin = false;
    await userEvent.click(await screen.findByRole('link', { name: '管理后台' }));
    expect(await screen.findByRole('heading', { name: '无管理权限' })).toBeVisible();
    expect(screen.queryByRole('rowheader', { name: '燕麦' })).not.toBeInTheDocument();
    expect(lists()).toHaveLength(3);
    second.unmount();
  });

  it('recovers list 401 through the shared refresh flow or returns to login if refresh fails', async () => {
    const { fetch, state, lists } = server();
    state.expireNextList = true;
    state.refreshable = true;
    const first = openAdmin();
    expect(await screen.findByRole('rowheader', { name: '燕麦' })).toBeVisible();
    expect(lists()).toHaveLength(2);
    expect(fetch.mock.calls.some(([path]) => path === '/api/v1/auth/refresh')).toBe(true);
    first.unmount();
    state.refreshable = false;
    state.expireNextList = true;
    openAdmin();
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('preserves server order, debounces search, filters by status and resets the page', async () => {
    const items = Array.from({ length: 21 }, (_, index) => ({ ...baseFood, id: `id-${index}`, name: `燕麦 ${21 - index}`, active: index !== 0 }));
    const { lists } = server({ items });
    openAdmin();
    expect(await screen.findByText('共 21 条记录')).toBeVisible();
    expect(screen.getAllByRole('rowheader')[0]).toHaveTextContent('燕麦 21');
    expect(screen.getByText('已停用')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(await screen.findByText('第 2 / 2 页')).toBeVisible();
    expect(screen.getAllByRole('rowheader')).toHaveLength(1);
    const search = screen.getByRole('searchbox', { name: '名称关键词' });
    fireEvent.change(search, { target: { value: '燕' } });
    fireEvent.change(search, { target: { value: '燕麦 21' } });
    expect(lists()).toHaveLength(2);
    expect(await screen.findByText('共 1 条记录')).toBeVisible();
    expect(screen.getByText('第 1 / 1 页')).toBeVisible();
    expect(lists()).toHaveLength(3);
    expect(new URL(lists()[2][0], 'http://localhost').searchParams.get('keyword')).toBe('燕麦 21');
    await userEvent.selectOptions(screen.getByLabelText('启用状态'), 'true');
    expect(await screen.findByRole('heading', { name: '没有匹配的食物' })).toBeVisible();
    await userEvent.selectOptions(screen.getByLabelText('启用状态'), 'false');
    expect(await screen.findByText('已停用')).toBeVisible();
  });

  it('validates fields and creates through shared Cookie/CSRF transport', async () => {
    const { fetch } = server();
    openAdmin();
    await userEvent.click(await screen.findByRole('button', { name: '新增食物' }));
    const editor = within(screen.getByRole('form', { name: '新增食物' }));
    await userEvent.click(editor.getByRole('button', { name: '保存食物' }));
    expect(editor.getByLabelText('食物名称')).toHaveAccessibleDescription('请输入食物名称');
    await fillCreate();
    expect(editor.getByText('营养成分 · 每 100 ml')).toBeVisible();
    fireEvent.change(editor.getByLabelText('脂肪（g）'), { target: { value: '-0.001' } });
    await userEvent.click(editor.getByRole('button', { name: '保存食物' }));
    expect(editor.getByLabelText('脂肪（g）')).toHaveAttribute('aria-invalid', 'true');
    expect(fetch.mock.calls.some(([path]) => path === endpoint)).toBe(false);
    fireEvent.change(editor.getByLabelText('脂肪（g）'), { target: { value: '.9' } });
    await userEvent.click(editor.getByRole('button', { name: '保存食物' }));
    expect(await screen.findByRole('rowheader', { name: '无糖豆浆' })).toBeVisible();
    expect(screen.queryByRole('form', { name: '新增食物' })).not.toBeInTheDocument();
    const [, init] = fetch.mock.calls.find(([path]) => path === endpoint)!;
    expect(init).toEqual(expect.objectContaining({ method: 'POST', credentials: 'include' }));
    expect(new Headers(init?.headers).get('X-XSRF-TOKEN')).toBe('csrf-test-token');
    expect(JSON.parse(String(init?.body))).toMatchObject({ basisQuantity: 100, basisUnit: 'ML', caloriesKcal: 31.125, fatG: 0.9, carbohydrateG: 0, fiberG: null });
  });

  it('prefills and edits disabled food, retaining input and mapping server field errors on failure', async () => {
    const { fetch, state } = server({ items: [{ ...baseFood, active: false }] });
    openAdmin();
    await clickRowAction('编辑 燕麦');
    const editor = within(screen.getByRole('form', { name: '编辑食物' }));
    expect(editor.getByLabelText('食物名称')).toHaveValue('燕麦');
    expect(editor.getByLabelText('热量（kcal）')).toHaveValue('370');
    expect(editor.getByLabelText(/品牌/)).toHaveValue('谷物品牌');
    fireEvent.change(editor.getByLabelText('食物名称'), { target: { value: '即食燕麦' } });
    state.writeFailure = () => failure(400, 'VALIDATION_ERROR', '请求校验失败', { name: '名称未通过校验' });
    await userEvent.click(editor.getByRole('button', { name: '保存食物' }));
    expect(await editor.findByRole('alert')).toHaveTextContent('请求校验失败');
    expect(editor.getByLabelText('食物名称')).toHaveAccessibleDescription('名称未通过校验');
    expect(editor.getByLabelText('食物名称')).toHaveValue('即食燕麦');
    state.writeFailure = undefined;
    await userEvent.click(editor.getByRole('button', { name: '保存食物' }));
    expect(await screen.findByRole('rowheader', { name: '即食燕麦' })).toBeVisible();
    expect(screen.getByText('已停用')).toBeVisible();
    const [, init] = fetch.mock.calls.find(([path]) => path === `${endpoint}/${baseFood.id}`)!;
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).not.toHaveProperty('active');
  });

  it('confirms status changes, shows failures and enables and disables the same item', async () => {
    const { fetch, state } = server();
    openAdmin();
    await clickRowAction('停用 燕麦');
    expect(screen.getByRole('heading', { name: '确认停用食物' })).toBeVisible();
    expect(fetch.mock.calls.some(([path]) => path.endsWith('/status'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    await clickRowAction('停用 燕麦');
    state.writeFailure = () => failure(503, 'UNAVAILABLE', '暂时无法更改状态');
    await userEvent.click(screen.getByRole('button', { name: '确认停用' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法更改状态');
    state.writeFailure = undefined;
    await userEvent.click(screen.getByRole('button', { name: '确认停用' }));
    expect(await screen.findByText('已停用')).toBeVisible();
    await clickRowAction('启用 燕麦');
    await userEvent.click(screen.getByRole('button', { name: '确认启用' }));
    expect(await screen.findByText('已启用')).toBeVisible();
    const requests = fetch.mock.calls.filter(([path]) => path === `${endpoint}/${baseFood.id}/status`);
    expect(requests.map(([, init]) => [init?.method, JSON.parse(String(init?.body))])).toEqual([
      ['PUT', { active: false }], ['PUT', { active: false }], ['PUT', { active: true }],
    ]);
  });

  it('recovers from a failed list request and hides the workbench when a write is forbidden', async () => {
    const { state } = server();
    state.listFailure = true;
    openAdmin();
    expect(await screen.findByRole('alert')).toHaveTextContent('目录暂不可用');
    expect(screen.queryByRole('button', { name: '新增食物' })).not.toBeInTheDocument();
    state.listFailure = false;
    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    await clickRowAction('停用 燕麦');
    state.admin = false;
    await userEvent.click(screen.getByRole('button', { name: '确认停用' }));
    expect(await screen.findByRole('heading', { name: '无管理权限' })).toBeVisible();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
