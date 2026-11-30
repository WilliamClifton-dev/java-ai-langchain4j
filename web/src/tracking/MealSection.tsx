import { type UseQueryResult, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { Meal, MealDay } from '../api/domain';
import { api, isApiError } from '../api/http';
import { MealEditor } from './MealEditor';
import { MealNutritionSummary, NutritionValues, unitLabel } from './MealNutritionSummary';
import { mealError, mealTypes, refreshNutrition } from './mealSupport';

export function MealSection({ date, query }: { date: string; query: UseQueryResult<MealDay> }) {
  const client = useQueryClient();
  const [editor, setEditor] = useState<{ meal?: Meal }>();
  const [confirmation, setConfirmation] = useState<Meal>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const deleting = useRef(false);
  const day = query.data;
  const ready = Boolean(day) && !query.isError && !query.isFetching;
  const canAdd = ready && (day?.nutritionSource === 'NONE' || day?.nutritionSource === 'MEALS');
  const canEdit = ready && day?.nutritionSource === 'MEALS';

  const refresh = () => refreshNutrition(client, date);
  async function handleFailure(error: unknown) {
    if (!isApiError(error)) return;
    if ([404, 412, 428].includes(error.status)) {
      setNotice({ text: mealError(error), error: true });
      setEditor(undefined);
      setConfirmation(undefined);
      await refresh();
    } else if (error.code === 'MEAL_NUTRITION_SOURCE_CONFLICT' || error.code === 'TRACKING_IDEMPOTENCY_CONFLICT') {
      await refresh();
    }
  }

  const remove = useMutation({
    mutationFn: (meal: Meal) => api.deleteMeal(date, meal),
    onSuccess: async () => {
      await refresh();
      setConfirmation(undefined);
      setNotice({ text: '餐次已删除。' });
    },
    onError: handleFailure,
    onSettled: () => { deleting.current = false; },
  });
  const actionBlocked = Boolean(editor || confirmation) || remove.isPending;

  return <section className="entry-form meal-section" aria-labelledby="meal-section-heading">
    <header className="meal-controls">
      <h2 id="meal-section-heading">逐餐饮食记录</h2>
      <button className="button button-primary" type="button" disabled={!canAdd || actionBlocked} onClick={() => { setNotice(undefined); setEditor({}); }}>添加餐次</button>
    </header>
    {query.isPending && <p role="status">正在读取当天饮食…</p>}
    {query.isError && <div className="notice notice-error" role="alert">{mealError(query.error)} <button type="button" className="button button-ghost" onClick={() => void query.refetch()}>重试读取饮食</button></div>}
    {notice && <p className={`notice notice-${notice.error ? 'error' : 'success'}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    {day && <>
      <MealNutritionSummary day={day} />
      {day.nutritionSource === 'NONE' && <p className="notice">可添加餐次或填写全天手动营养汇总。同一天只能选择一种方式，以首次保存成功的记录为准。</p>}
      {day.nutritionSource === 'MANUAL' && <p className="notice">当天已使用全天手动记录，不能再添加逐餐记录。</p>}
      {day.nutritionSource === 'MEALS' && <p className="notice">已记录的餐次会计入每日营养统计；未记录的餐次不会自动补齐，当前汇总不一定代表全天完整摄入。</p>}
    </>}
    {editor && <MealEditor date={date} meal={editor.meal} allowed={editor.meal ? canEdit : canAdd}
      onCancel={() => setEditor(undefined)} onFailure={handleFailure} onSaved={async (message) => {
        await refresh();
        setEditor(undefined);
        setNotice({ text: message ?? '餐次已保存。' });
      }} />}
    {day?.nutritionSource === 'MEALS' && Object.entries(mealTypes).map(([type, label]) => {
      const meals = day.meals.filter((meal) => meal.mealType === type);
      if (!meals.length) return null;
      return <section className="meal-group" key={type} aria-label={`${label}餐次`}>
        <h3>{label}</h3>
        {meals.map((meal) => <article className="meal-card" key={meal.id} aria-label={`${label}${meal.localTime ? ` ${meal.localTime}` : ''}`}>
          <header className="meal-controls">
            <h4>{label} {meal.localTime && <time>{meal.localTime}</time>}</h4>
            <div className="meal-controls">
              <button type="button" className="button button-ghost" disabled={!canEdit || actionBlocked} onClick={() => { setNotice(undefined); setEditor({ meal }); }}>编辑餐次</button>
              <button type="button" className="button button-ghost" disabled={!canEdit || actionBlocked} onClick={() => { setNotice(undefined); remove.reset(); setConfirmation(meal); }}>删除餐次</button>
            </div>
          </header>
          {confirmation?.id === meal.id && <div className="meal-confirm">
            <p>确定删除整个餐次及其所有餐项？此操作无法撤销。</p>
            {remove.isError && <p className="notice notice-error" role="alert">{mealError(remove.error)}</p>}
            <div className="meal-controls">
              <button className="button button-primary" type="button" disabled={!canEdit || remove.isPending} onClick={() => {
                if (!canEdit || deleting.current) return;
                deleting.current = true;
                remove.mutate(confirmation);
              }}>{remove.isPending ? '正在删除…' : '确认删除'}</button>
              <button className="button button-ghost" type="button" disabled={remove.isPending} onClick={() => setConfirmation(undefined)}>取消删除</button>
            </div>
          </div>}
          <ul className="meal-item-list">{meal.items.map((item) => <li key={item.id}>
            <strong>{item.snapshot.name}</strong>{item.snapshot.brand ? ` · ${item.snapshot.brand}` : ''} · {item.amount} {unitLabel(item.unit)}
            <NutritionValues values={item.contribution} />
          </li>)}</ul>
          <section className="meal-subtotal" aria-label="餐次营养小计"><h5>餐次营养小计</h5><NutritionValues values={meal.subtotal} /></section>
        </article>)}
      </section>;
    })}
  </section>;
}
