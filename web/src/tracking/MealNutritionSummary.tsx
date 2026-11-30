import type { FoodBasisUnit, MealDay, MealNutritionTotals, NutritionLog } from '../api/domain';

const display = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 8 });
export const unitLabel = (unit: FoodBasisUnit) => unit === 'G' ? 'g' : 'ml';

type Values = Pick<NutritionLog, 'energyKcal' | 'proteinG' | 'carbohydrateG' | 'fatG'>
  & Partial<Pick<MealNutritionTotals, 'fiberG' | 'sodiumMg'>>;

export function NutritionValues({ values }: { values: Values }) {
  const rows = [
    { label: '热量', value: values.energyKcal, unit: 'kcal' },
    { label: '蛋白质', value: values.proteinG, unit: 'g' },
    { label: '碳水化合物', value: values.carbohydrateG, unit: 'g' },
    { label: '脂肪', value: values.fatG, unit: 'g' },
    { label: '纤维', value: values.fiberG, unit: 'g' },
    { label: '钠', value: values.sodiumMg, unit: 'mg' },
  ];
  return <dl className="nutrition-values">{rows.map(({ label, value, unit }) =>
    value != null && Number.isFinite(value) && <div key={label}><dt>{label}</dt><dd>{display.format(value)} {unit}</dd></div>,
  )}</dl>;
}

export function MealNutritionSummary({ day }: { day: MealDay }) {
  return <section className="meal-day-summary" aria-label="每日营养概览">
    <h3>{day.nutritionSource === 'MANUAL' ? '全天手动营养汇总' : '每日营养概览'}</h3>
    {day.nutritionSource === 'NONE' && <p>尚无营养记录</p>}
    {day.nutrition && day.nutritionSource !== 'NONE' && <NutritionValues values={{ ...day.nutrition,
      fiberG: day.mealTotals?.fiberG, sodiumMg: day.mealTotals?.sodiumMg }} />}
  </section>;
}
