import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import type { Food, FoodInput } from '../api/domain';
import { api, isApiError } from '../api/http';
import { basisLabel, FoodEditor } from './FoodEditor';

const queryKey = ['admin', 'foods'] as const;
const pageSize = 20;
const maxPage = 1_000_000;
type StatusFilter = 'all' | 'true' | 'false';
type Action = { kind: 'create' } | { kind: 'edit' | 'status'; food: Food };

function errorMessage(error: unknown, fallback: string) {
  return isApiError(error) ? error.message : fallback;
}

export function FoodsPage() {
  const location = useLocation();
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ keyword: '', active: 'all' as StatusFilter, page: 0 });
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState('');
  const [accessRevoked, setAccessRevoked] = useState(false);
  const pendingSearch = search.trim() !== filters.keyword;

  useEffect(() => {
    if (!pendingSearch) return;
    const timer = window.setTimeout(() => setFilters((current) => ({ ...current, keyword: search.trim(), page: 0 })), 300);
    return () => window.clearTimeout(timer);
  }, [search, pendingSearch]);

  // The list request is also the permission check. Never open the workbench based on a cached result.
  const list = useQuery({
    queryKey: [...queryKey, filters],
    queryFn: ({ signal }) => api.listAdminFoods({
      keyword: filters.keyword, page: filters.page, pageSize,
      active: filters.active === 'all' ? undefined : filters.active === 'true',
    }, signal),
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    staleTime: 0,
  });
  const data = list.isFetchedAfterMount ? list.data : undefined;
  const lastPage = data ? Math.min(maxPage, Math.max(0, Math.ceil(data.totalItems / data.pageSize) - 1)) : 0;

  useEffect(() => {
    if (data && !list.isFetching && !list.isError && filters.page > lastPage) {
      setFilters((current) => ({ ...current, page: lastPage }));
    }
  }, [data, filters.page, lastPage, list.isError, list.isFetching]);

  async function complete(message: string) {
    setAction(null);
    setNotice(message);
    await client.invalidateQueries({ queryKey });
  }

  function handleWriteError(error: unknown) {
    if (isApiError(error) && error.status === 403 && !isApiError(error, 'INVALID_CSRF_TOKEN')) {
      setAction(null);
      setAccessRevoked(true);
      client.removeQueries({ queryKey, type: 'inactive' });
    }
  }

  const save = useMutation({
    mutationFn: (input: FoodInput) => action?.kind === 'edit' ? api.updateFood(action.food.id, input) : api.createFood(input),
    onSuccess: () => complete(action?.kind === 'edit' ? '食物已更新。' : '食物已新增并启用。'),
    onError: handleWriteError,
  });
  const changeStatus = useMutation({
    mutationFn: (food: Food) => api.setFoodActive(food.id, !food.active),
    onSuccess: (food) => complete(food.active ? '食物已启用。' : '食物已停用。'),
    onError: handleWriteError,
  });

  if (isApiError(list.error) && list.error.status === 401) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  if (accessRevoked || (isApiError(list.error) && list.error.status === 403)) {
    return (
      <main className="workspace admin-workspace">
        <section className="admin-panel admin-state" role="alert">
          <h1>无管理权限</h1>
          <p>当前账号无法维护食物目录。请返回用户端，或联系运维人员确认权限。</p>
        </section>
      </main>
    );
  }

  function open(next: Action) {
    setNotice('');
    changeStatus.reset();
    setAction(next);
  }

  function changeFilter(active: StatusFilter) {
    setFilters({ active, keyword: search.trim(), page: 0 });
  }

  return (
    <main className="workspace admin-workspace">
      <div className="admin-heading">
        <div className="page-heading">
          <h1>食物管理</h1>
          <p>维护共享食物目录。每条记录的营养值均以 100 g 或 100 ml 为基准。</p>
        </div>
        {data && !action && <button type="button" className="button button-primary" onClick={() => open({ kind: 'create' })}>
          <Plus size={17} aria-hidden="true" />新增食物
        </button>}
      </div>

      {notice && <div className="notice notice-success admin-notice" role="status">{notice}</div>}
      {action && action.kind !== 'status' && (
        <FoodEditor key={action.kind === 'edit' ? action.food.id : 'create'} food={action.kind === 'edit' ? action.food : undefined}
          onCancel={() => setAction(null)} onSave={save.mutateAsync} />
      )}
      {action?.kind === 'status' && (
        <section className="admin-panel admin-confirm" aria-labelledby="food-status-heading">
          <h2 id="food-status-heading">确认{action.food.active ? '停用' : '启用'}食物</h2>
          <p>「{action.food.name}」{action.food.active ? '停用后将不再出现在普通用户的查询结果中。' : '启用后将重新出现在普通用户的查询结果中。'}</p>
          {changeStatus.isError && <div className="notice notice-error" role="alert">
            {errorMessage(changeStatus.error, '无法更新状态，请检查网络后重试。')}
          </div>}
          <div className="admin-actions admin-form-actions">
            <button type="button" className="button button-secondary" autoFocus disabled={changeStatus.isPending} onClick={() => setAction(null)}>取消</button>
            <button type="button" className="button button-primary" disabled={changeStatus.isPending} onClick={() => changeStatus.mutate(action.food)}>
              {changeStatus.isPending ? '正在更新…' : `确认${action.food.active ? '停用' : '启用'}`}
            </button>
          </div>
        </section>
      )}

      <section className="admin-panel admin-list" aria-labelledby="food-list-heading">
        <div className="admin-list-header">
          <h2 id="food-list-heading">食物目录</h2>
          {data && <p className="admin-muted">共 {data.totalItems} 条记录</p>}
        </div>
        <div className="admin-filters">
          <div className="field">
            <label htmlFor="food-search">名称关键词</label>
            <input id="food-search" type="search" placeholder="例如：燕麦" maxLength={160} value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="food-filter">启用状态</label>
            <select id="food-filter" value={filters.active} onChange={(event) => changeFilter(event.target.value as StatusFilter)}>
              <option value="all">全部</option><option value="true">启用</option><option value="false">停用</option>
            </select>
          </div>
        </div>
        {list.isError ? (
          <div className="admin-state" role="alert">
            <h3>无法加载食物目录</h3>
            <p>{errorMessage(list.error, '请检查网络后重试。')}</p>
            <button type="button" className="button button-secondary" onClick={() => void list.refetch()} disabled={list.isFetching}>重试</button>
          </div>
        ) : !data ? (
          <div className="admin-state" role="status"><span className="spinner" aria-hidden="true" />正在加载食物目录…</div>
        ) : (
          <>
            {data.items.length === 0 ? (
              <div className="admin-state"><h3>没有匹配的食物</h3><p>请调整搜索和筛选条件，或新增一条食物记录。</p></div>
            ) : (
              <>
                <p className="admin-muted admin-scroll-hint">横向滑动查看全部列和操作。</p>
                <FoodTable foods={data.items} actionOpen={action !== null} onAction={open} />
              </>
            )}
            <div className="admin-pagination">
              <span className="admin-muted" role="status">第 {Math.min(filters.page, lastPage) + 1} / {lastPage + 1} 页</span>
              <div className="admin-actions">
                <button type="button" className="button button-secondary" disabled={filters.page === 0 || pendingSearch || list.isFetching}
                  onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>
                  <ChevronLeft size={16} aria-hidden="true" />上一页
                </button>
                <button type="button" className="button button-secondary" disabled={filters.page >= lastPage || pendingSearch || list.isFetching}
                  onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>
                  下一页<ChevronRight size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

function FoodTable({ foods, actionOpen, onAction }: { foods: Food[]; actionOpen: boolean; onAction(action: Action): void }) {
  return (
    <div className="admin-table-scroll" tabIndex={0} role="region" aria-label="食物列表，可横向滚动">
      <table className="admin-table">
        <caption className="admin-sr-only">食物列表：每行的营养成分以标示的基准计量</caption>
        <thead><tr>
          <th scope="col">食物名称</th><th scope="col">品牌</th><th scope="col">分类</th><th scope="col">营养基准</th>
          <th scope="col">热量（kcal）</th><th scope="col">蛋白质（g）</th><th scope="col">碳水化合物（g）</th>
          <th scope="col">脂肪（g）</th><th scope="col">状态</th><th scope="col">操作</th>
        </tr></thead>
        <tbody>{foods.map((food) => (
          <tr key={food.id}>
            <th scope="row" className="admin-food-name">{food.name}</th><td>{food.brand ?? '—'}</td><td>{food.category ?? '—'}</td>
            <td className="admin-nowrap">{basisLabel(food.basisUnit)}</td><td>{food.caloriesKcal}</td><td>{food.proteinG}</td>
            <td>{food.carbohydrateG}</td><td>{food.fatG}</td>
            <td><span className={`admin-status${food.active ? ' admin-status-enabled' : ''}`}>{food.active ? '已启用' : '已停用'}</span></td>
            <td><div className="admin-actions admin-row-actions">
              <button className="button button-secondary" aria-label={`编辑 ${food.name}`} type="button" disabled={actionOpen} onClick={() => onAction({ kind: 'edit', food })}>编辑</button>
              <button className="button button-secondary" aria-label={`${food.active ? '停用' : '启用'} ${food.name}`} type="button" disabled={actionOpen}
                onClick={() => onAction({ kind: 'status', food })}>{food.active ? '停用' : '启用'}</button>
            </div></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
