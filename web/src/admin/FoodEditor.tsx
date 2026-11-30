import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';

import type { Food, FoodBasisUnit, FoodInput } from '../api/domain';
import { isApiError } from '../api/http';

const textFields = [
  { key: 'name', label: '食物名称', maxLength: 160 },
  { key: 'brand', label: '品牌', maxLength: 120 },
  { key: 'category', label: '分类', maxLength: 80 },
  { key: 'source', label: '数据来源', maxLength: 255 },
  { key: 'notes', label: '备注', maxLength: 1000 },
] as const;
const nutritionFields = [
  { key: 'caloriesKcal', label: '热量（kcal）', max: 2000, required: true },
  { key: 'proteinG', label: '蛋白质（g）', max: 200, required: true },
  { key: 'carbohydrateG', label: '碳水化合物（g）', max: 200, required: true },
  { key: 'fatG', label: '脂肪（g）', max: 200, required: true },
  { key: 'fiberG', label: '膳食纤维（g）', max: 200, required: false },
  { key: 'sodiumMg', label: '钠（mg）', max: 100000, required: false },
] as const;

type TextField = (typeof textFields)[number]['key'];
type NutritionField = (typeof nutritionFields)[number]['key'];
type Field = TextField | NutritionField | 'basisUnit';
type Draft = Record<TextField | NutritionField, string> & { basisUnit: FoodBasisUnit };
type FieldErrors = Partial<Record<Field, string>>;
const fieldOrder = [...textFields.slice(0, 3).map(({ key }) => key), 'basisUnit',
  ...nutritionFields.map(({ key }) => key), 'source', 'notes'] as const;

export function basisLabel(unit: FoodBasisUnit) {
  return unit === 'G' ? '每 100 g' : '每 100 ml';
}

function initialDraft(food: Food | undefined): Draft {
  return {
    name: food?.name ?? '', brand: food?.brand ?? '', category: food?.category ?? '',
    basisUnit: food?.basisUnit ?? 'G', caloriesKcal: String(food?.caloriesKcal ?? ''),
    proteinG: String(food?.proteinG ?? ''), carbohydrateG: String(food?.carbohydrateG ?? ''),
    fatG: String(food?.fatG ?? ''), fiberG: String(food?.fiberG ?? ''), sodiumMg: String(food?.sodiumMg ?? ''),
    source: food?.source ?? '', notes: food?.notes ?? '',
  };
}

function validate(draft: Draft): FieldErrors {
  const errors: FieldErrors = {};
  if (!draft.name.trim()) errors.name = '请输入食物名称';
  for (const { key, label, maxLength } of textFields) {
    if (draft[key].length > maxLength) errors[key] = `${label}不能超过 ${maxLength} 个字符`;
  }
  for (const { key, label, max, required } of nutritionFields) {
    const value = draft[key].trim();
    if (!value) {
      if (required) errors[key] = `请输入${label}`;
    } else if (!/^(?:\d+(?:\.\d{0,3})?|\.\d{1,3})$/.test(value) || Number(value) > max) {
      errors[key] = `请输入 0–${max} 的数值，最多三位小数`;
    }
  }
  return errors;
}

function toInput(draft: Draft): FoodInput {
  return {
    name: draft.name.trim(), brand: draft.brand.trim() || null, category: draft.category.trim() || null,
    basisQuantity: 100, basisUnit: draft.basisUnit,
    caloriesKcal: Number(draft.caloriesKcal), proteinG: Number(draft.proteinG),
    carbohydrateG: Number(draft.carbohydrateG), fatG: Number(draft.fatG),
    fiberG: draft.fiberG.trim() ? Number(draft.fiberG) : null,
    sodiumMg: draft.sodiumMg.trim() ? Number(draft.sodiumMg) : null,
    source: draft.source.trim() || null, notes: draft.notes.trim() || null,
  };
}

interface FoodEditorProps {
  food?: Food;
  onCancel(): void;
  onSave(input: FoodInput): Promise<unknown>;
}

export function FoodEditor({ food, onCancel, onSave }: FoodEditorProps) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState(() => initialDraft(food));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  function update<K extends Field>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  }

  function focusError(fieldErrors: FieldErrors) {
    const key = fieldOrder.find((field) => fieldErrors[field]);
    if (key) form.current?.querySelector<HTMLElement>(`[name="${key}"]`)?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaveError('');
    const validation = validate(draft);
    setErrors(validation);
    if (Object.keys(validation).length) {
      focusError(validation);
      return;
    }
    setSaving(true);
    try {
      await onSave(toInput(draft));
    } catch (error) {
      if (isApiError(error)) {
        setErrors(Object.fromEntries(fieldOrder.flatMap((key) =>
          error.details[key] ? [[key, error.details[key]]] : [])));
        setSaveError(error.message);
      } else {
        setSaveError('无法保存食物，请检查网络后重试。');
      }
    } finally {
      setSaving(false);
    }
  }

  function control(key: Field) {
    return {
      id: `${id}-${key}`, name: key, value: draft[key],
      'aria-invalid': errors[key] ? true : undefined,
      'aria-describedby': errors[key] ? `${id}-${key}-error` : undefined,
    };
  }

  function fieldError(key: Field) {
    return errors[key] && <span className="form-error" id={`${id}-${key}-error`}>{errors[key]}</span>;
  }

  function textField({ key, label, maxLength }: (typeof textFields)[number]) {
    const props = { ...control(key), maxLength, onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update(key, event.target.value) };
    return (
      <div className={`field${key === 'notes' ? ' food-notes' : ''}`} key={key}>
        <label htmlFor={props.id}>{label}{key !== 'name' && <span className="admin-optional">（选填）</span>}</label>
        {key === 'notes' ? <textarea {...props} rows={3} /> : <input {...props} required={key === 'name'} autoFocus={key === 'name'} />}
        {fieldError(key)}
      </div>
    );
  }

  return (
    <form ref={form} className="admin-panel food-editor" aria-labelledby={`${id}-title`} onSubmit={(event) => void submit(event)} noValidate>
      <h2 id={`${id}-title`}>{food ? '编辑食物' : '新增食物'}</h2>
      <p className="admin-muted">{food ? '编辑不会改变该食物的启用状态。' : '新建食物保存后默认启用。'}</p>
      <fieldset disabled={saving} className="admin-fields">
        <legend className="admin-sr-only">基本信息</legend>
        <div className="food-editor-grid">
          {textFields.slice(0, 3).map(textField)}
          <div className="field">
            <label htmlFor={`${id}-basisUnit`}>基准单位</label>
            <select {...control('basisUnit')} onChange={(event) => update('basisUnit', event.target.value as FoodBasisUnit)}>
              <option value="G">G（克）</option><option value="ML">ML（毫升）</option>
            </select>
            {fieldError('basisUnit')}
          </div>
        </div>
      </fieldset>
      <fieldset disabled={saving} className="admin-fields">
        <legend>营养成分 · {basisLabel(draft.basisUnit)}</legend>
        <p className="admin-muted">下方所有数值均按{basisLabel(draft.basisUnit)}填写，最多三位小数；不会自动换算单位。</p>
        <div className="food-editor-grid">
          {nutritionFields.map(({ key, label, required }) => (
            <div className="field" key={key}>
              <label htmlFor={`${id}-${key}`}>{label}{!required && <span className="admin-optional">（选填）</span>}</label>
              <input {...control(key)} inputMode="decimal" required={required} onChange={(event) => update(key, event.target.value)} />
              {fieldError(key)}
            </div>
          ))}
          {textFields.slice(3).map(textField)}
        </div>
      </fieldset>
      {saveError && <div className="notice notice-error" role="alert">{saveError}</div>}
      <div className="admin-actions admin-form-actions">
        <button type="button" className="button button-secondary" onClick={onCancel} disabled={saving}>取消</button>
        <button type="submit" className="button button-primary" disabled={saving}>{saving ? '正在保存…' : '保存食物'}</button>
      </div>
    </form>
  );
}
