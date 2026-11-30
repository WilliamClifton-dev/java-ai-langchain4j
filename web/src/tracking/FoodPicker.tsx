import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { Food } from '../api/domain';
import { api, isApiError } from '../api/http';
import { mealError } from './mealSupport';
import { unitLabel } from './MealNutritionSummary';

const PAGE_SIZE = 8;

export function FoodPicker({ onSelect, onClose, originalFoodId }: {
  onSelect: (food: Food) => void; onClose: () => void; originalFoodId?: string;
}) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState({ keyword: '', page: 0 });
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState('');
  const lookup = useRef<AbortController | null>(null);
  const keyword = input.trim();
  const settled = keyword === search.keyword;
  useEffect(() => {
    if (settled) return;
    const timer = window.setTimeout(() => setSearch({ keyword, page: 0 }), 300);
    return () => window.clearTimeout(timer);
  }, [settled, keyword]);
  useEffect(() => () => lookup.current?.abort(), []);

  const results = useQuery({
    queryKey: ['foods', 'public', search.keyword, search.page, PAGE_SIZE],
    queryFn: ({ signal }) => api.listFoods({ ...search, pageSize: PAGE_SIZE }, signal),
    enabled: settled,
  });

  async function select(id: string) {
    if (lookup.current) return;
    const controller = new AbortController();
    lookup.current = controller;
    setSelecting(true);
    setError('');
    try {
      const food = await api.getFood(id, controller.signal);
      if (!food.active) {
        setError('此食品已停用，请选择其他食品。');
        void results.refetch();
      } else if (!controller.signal.aborted) onSelect(food);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(isApiError(failure) && failure.status === 404 ? '此食品已停用或不存在，请选择其他食品。' : mealError(failure));
      if (isApiError(failure) && failure.status === 404) void results.refetch();
    } finally {
      lookup.current = null;
      if (!controller.signal.aborted) setSelecting(false);
    }
  }

  return <div className="food-picker">
    <div className="meal-controls">
      <label className="field"><span>搜索食品</span><input autoFocus type="search" value={input} maxLength={160} onChange={(event) => { setInput(event.target.value); setError(''); }} disabled={selecting} placeholder="输入食品名称" /></label>
      <button className="button button-ghost" type="button" onClick={onClose}>关闭搜索</button>
    </div>
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    {(!settled || results.isPending) && <p role="status">正在搜索食品…</p>}
    {settled && results.isError && <div className="notice notice-error" role="alert">{mealError(results.error)} <button className="button button-ghost" type="button" onClick={() => void results.refetch()}>重试搜索</button></div>}
    {settled && !results.isError && results.data && <>
      {results.data.items.length === 0 && <p>未找到符合条件的食品。</p>}
      <ul className="food-results">
        {results.data.items.map((food) => <li key={food.id}>
          <button className="food-result" type="button" disabled={selecting || !food.active || food.id === originalFoodId} onClick={() => void select(food.id)}>
            <strong>{food.name}{food.brand && <small> · {food.brand}</small>}</strong>
            <span>每 {food.basisQuantity} {unitLabel(food.basisUnit)}：{food.caloriesKcal} kcal · 蛋白质 {food.proteinG} g · 碳水 {food.carbohydrateG} g · 脂肪 {food.fatG} g</span>
            {food.id === originalFoodId && <span>该餐项原食品，保留历史快照</span>}
          </button>
        </li>)}
      </ul>
      {results.data.totalItems > PAGE_SIZE && <div className="meal-controls">
        <button className="button button-ghost" type="button" disabled={selecting || search.page === 0} onClick={() => setSearch({ keyword, page: search.page - 1 })}>上一页</button>
        <span>第 {search.page + 1} / {Math.ceil(results.data.totalItems / PAGE_SIZE)} 页</span>
        <button className="button button-ghost" type="button" disabled={selecting || (search.page + 1) * PAGE_SIZE >= results.data.totalItems} onClick={() => setSearch({ keyword, page: search.page + 1 })}>下一页</button>
      </div>}
    </>}
  </div>;
}
