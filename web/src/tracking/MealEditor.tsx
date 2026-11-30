import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Food, Meal, MealFoodSnapshot, MealInput, MealType } from '../api/domain';
import { ApiError, api, isApiError } from '../api/http';
import { FoodPicker } from './FoodPicker';
import { NutritionValues, unitLabel } from './MealNutritionSummary';
import { mealError, mealTypes, newKey, parsePortion } from './mealSupport';

type DraftItem = { key: string; original?: Meal['items'][number]; food?: Food; amount: string };
type Attempt = { key: string; sent: boolean };
const empty = (): DraftItem => ({ key: newKey('item'), amount: '' });
const basis = (item: DraftItem): Food | MealFoodSnapshot | undefined => item.food ?? item.original?.snapshot;

export function MealEditor({ date, meal, allowed, onCancel, onSaved, onFailure }: {
  date: string; meal?: Meal; allowed: boolean; onCancel: () => void;
  onSaved: (message?: string) => Promise<void>; onFailure: (error: unknown) => Promise<void>;
}) {
  const [mealType, setMealType] = useState<MealType>(meal?.mealType ?? 'BREAKFAST');
  const [localTime, setTime] = useState(meal?.localTime ?? '');
  const [items, setItems] = useState<DraftItem[]>(() => meal?.items.map((original) => ({
    key: original.id, original, amount: String(original.amount),
  })) ?? [empty()]);
  const [picker, setPicker] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const [availability, setAvailability] = useState<Record<string, string>>({});
  const attempts = useRef(new Map<string, Attempt>());
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  const save = useMutation({
    retry: false,
    mutationFn: async (input: MealInput) => {
      const signature = JSON.stringify(input);
      const attempt = attempts.current.get(signature) ?? { key: newKey('meal'), sent: false };
      if (!meal) attempts.current.set(signature, attempt);
      // Recheck newly selected food at save time; an exact POST retry must reach its original receipt
      // even if a previous response was lost and the catalog has changed since it committed.
      if (meal || !attempt.sent) {
        const ids = [...new Set(input.items.flatMap((item) => item.foodId ? [item.foodId] : []))];
        const unavailable: Record<string, string> = {};
        await Promise.all(ids.map(async (id) => {
          try {
            const food = await api.getFood(id);
            if (!food.active || input.items.some((item) => item.foodId === id && item.unit !== food.basisUnit)) {
              unavailable[id] = '食品已停用或基准单位已变更，请重新选择。';
            }
          } catch (error) {
            if (!isApiError(error) || error.status !== 404) throw error;
            unavailable[id] = '食品已停用或不存在，请重新选择。';
          }
        }));
        setAvailability(unavailable);
        if (Object.keys(unavailable).length) throw new ApiError(409, 'MEAL_FOOD_UNAVAILABLE', '有食品不可用');
      }
      if (meal) { await api.updateMeal(date, meal, input); return undefined; }
      attempt.sent = true;
      try {
        const { data } = await api.createMeal(date, input, attempt.key);
        return data.replayed && !data.meal ? '上次提交已处理，但餐次已被删除；没有重复创建。' : undefined;
      } catch (error) {
        if (isApiError(error, 'MEAL_FOOD_UNAVAILABLE')) attempt.sent = false;
        throw error;
      }
    },
    onSuccess: onSaved,
    onError: onFailure,
    onSettled: () => { busy.current = false; },
  });

  function patch(key: string, update: (item: DraftItem) => DraftItem) {
    setItems((previous) => previous.map((item) => item.key === key ? update(item) : item));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!allowed || busy.current || picker || items.length === 0) return;
    const valid = items.every((item) => basis(item) && parsePortion(item.amount) !== undefined);
    if (!valid) { setInvalid(true); return; }
    busy.current = true;
    save.mutate({ mealType, localTime: localTime ? localTime.length === 5 ? `${localTime}:00` : localTime : null,
      items: items.map((item) => ({
        ...(item.original && { itemId: item.original.id }),
        ...(item.food && { foodId: item.food.id }),
        amount: parsePortion(item.amount)!, unit: basis(item)!.basisUnit,
      })),
    });
  }

  return <form className="meal-editor" aria-label={meal ? '编辑餐次' : '新增餐次'} onSubmit={submit} noValidate>
    <h3 ref={heading} tabIndex={-1}>{meal ? '编辑餐次' : '新增餐次'}</h3>
    {!allowed && <p className="notice notice-warning" role="status">当前不能保存此餐次，请查看当天记录状态。</p>}
    <fieldset disabled={save.isPending} className="meal-fields">
      <div className="compact-form-grid">
        <label className="field"><span>餐次类型</span><select value={mealType} onChange={(event) => setMealType(event.target.value as MealType)}>
          {Object.entries(mealTypes).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select></label>
        <label className="field"><span>进餐时间（可选）</span><input type="time" step="1" value={localTime} onChange={(event) => setTime(event.target.value)} /></label>
      </div>
      {items.map((item, index) => {
        const food = basis(item);
        const amount = parsePortion(item.amount);
        const badAmount = invalid && amount === undefined;
        const itemError = item.food && availability[item.food.id];
        const portionLabel = `第 ${index + 1} 项摄入量${food ? `（${unitLabel(food.basisUnit)}）` : ''}`;
        const portionId = `meal-portion-${item.key}`;
        return <section className="meal-editor-item" key={item.key} aria-label={`第 ${index + 1} 个餐项`}>
          <div className="meal-controls">
            <strong>{food ? `${food.name}${food.brand ? ` · ${food.brand}` : ''}` : `第 ${index + 1} 项：未选择食品`}</strong>
            {picker !== item.key && <button className="button button-ghost" type="button" onClick={() => setPicker(item.key)}>{food ? '更换食品' : '选择食品'}</button>}
            {item.original && item.food && <button className="button button-ghost" type="button" onClick={() => {
              patch(item.key, (current) => ({ ...current, food: undefined,
                amount: current.food?.basisUnit === current.original?.unit ? current.amount : String(current.original?.amount ?? '') }));
              setPicker(undefined);
            }}>恢复原食品</button>}
            <button className="button button-ghost" type="button" disabled={items.length === 1} onClick={() => {
              setItems((current) => current.filter((entry) => entry.key !== item.key));
              if (picker === item.key) setPicker(undefined);
            }}>移除餐项</button>
          </div>
          {item.original && !item.food && <p className="muted">使用记录时的营养快照；可在不更换食品的情况下调整份量。</p>}
          {invalid && !food && <p className="notice notice-error" role="alert">请选择食品。</p>}
          {itemError && <p className="notice notice-error" role="alert">{itemError}</p>}
          {picker === item.key && <FoodPicker key={item.key} originalFoodId={item.original?.foodId} onClose={() => setPicker(undefined)} onSelect={(selected) => {
            patch(item.key, (current) => ({ ...current, food: selected,
              amount: food?.basisUnit === selected.basisUnit ? current.amount : '' }));
            setAvailability((current) => ({ ...current, [selected.id]: '' }));
            setPicker(undefined);
          }} />}
          <label className="field" htmlFor={portionId}><span>{portionLabel}</span><input id={portionId} type="text" inputMode="decimal" value={item.amount} disabled={!food}
            aria-invalid={badAmount || undefined} aria-describedby={badAmount ? `${portionId}-error` : undefined} onChange={(event) => patch(item.key, (current) => ({ ...current, amount: event.target.value }))} /></label>
          {badAmount && <p id={`${portionId}-error`} className="notice notice-error" role="alert">摄入量须为 0.001–5000，最多三位小数。</p>}
          {food && amount !== undefined && <div className="meal-preview">
            <p>营养预估 · 以服务器保存结果为准</p>
            <NutritionValues values={preview(food, amount)} />
          </div>}
        </section>;
      })}
      <button className="button button-ghost" type="button" disabled={items.length >= 50 || picker !== undefined} onClick={() => setItems((current) => [...current, empty()])}>添加食品</button>
    </fieldset>
    {save.isError && <p className="notice notice-error" role="alert">{mealError(save.error)}</p>}
    <div className="meal-controls">
      <button className="button button-primary" type="submit" disabled={save.isPending || !allowed || picker !== undefined}>{save.isPending ? '正在保存…' : '保存餐次'}</button>
      <button className="button button-ghost" type="button" disabled={save.isPending} onClick={onCancel}>取消</button>
    </div>
  </form>;
}

function preview(food: Food | MealFoodSnapshot, amount: number) {
  const ratio = amount / food.basisQuantity;
  const optional = (value: number | null | undefined) => value == null ? null : value * ratio;
  return { energyKcal: food.caloriesKcal * ratio, proteinG: food.proteinG * ratio,
    carbohydrateG: food.carbohydrateG * ratio, fatG: food.fatG * ratio,
    fiberG: optional(food.fiberG), sodiumMg: optional(food.sodiumMg) };
}
