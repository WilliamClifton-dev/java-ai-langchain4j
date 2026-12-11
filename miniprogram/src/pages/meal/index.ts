import { formError } from '../../ui/form-error';
import { ApiError } from '../../api/contract';
import { routes, signedInRoute, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { describeError, DraftItem, Food, Meal, mealPayload, mealTag, mealTypes, nutrient, shiftDate, unitLabel } from '../../nutrition/model';
import { attempts, nutrition } from '../../nutrition/runtime';
import { FoodSearch, SearchState } from '../../nutrition/search';

type Row = DraftItem & { key: number; name: string; unitText: string };
const initialSearch = (): SearchState => ({ items: [], phase: 'idle', more: false, error: '' });
interface Editor {
  owner: string;
  search: FoodSearch;
  read?: object;
  detail?: object;
  selectedFoodId?: string;
  tag?: string;
  nextRow: number;
}
const editors = new WeakMap<object, Editor>();
const permitted = () => signedInRoute(session.snapshot()) === routes.home;
const owns = (page: object, editor: Editor) => {
  const state = session.snapshot();
  return editors.get(page) === editor && state.phase === 'signed-in' && !state.profileInitializationRequired && state.userId === editor.owner;
};
const uncertain = (error: unknown) => !(error instanceof ApiError) || error.status === 0 || error.status >= 500 || error.status === 408;

Page({
  data: { ready: false, loading: false, busy: false, blocked: true, done: false, pending: false,
    date: '', id: '', mealTypes, typeIndex: 0, localTime: '', timePickerValue: '12:00', rows: [] as Row[],
    keyword: '', search: initialSearch(), selected: null as (Food & { unitText: string; fiberText: string; sodiumText: string }) | null,
    reloadMode: '' as '' | 'read' | 'discard', canRetryFood: false, detailLoading: false, amount: '', error: '', foodError: '', notice: '' },
  onLoad(options: Record<string, string | undefined>) {
    const state = session.snapshot();
    if (state.phase !== 'signed-in' || state.profileInitializationRequired) return;
    const date = options.date ?? '';
    const id = options.id ?? '';
    if (!shiftDate(date, 0) || (id && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) {
      this.setData({ ready: true, error: '餐次地址无效，请从首页重新打开。' });
      return;
    }
    const editor: Editor = { owner: state.userId, nextRow: 0, search: new FoodSearch(nutrition.findFoods, search => {
      if (owns(this, editor)) this.setData({ search });
    }) };
    editors.set(this, editor);
    this.setData({ ready: true, date, id });
    void this.loadLatest();
  },
  onShow() { syncAuthRoute(); },
  onUnload() {
    editors.get(this)?.search.dispose();
    editors.delete(this);
  },
  async readDay(editor: Editor) {
    const read = {};
    editor.read = read;
    try {
      const day = await nutrition.day(this.data.date);
      if (owns(this, editor) && editor.read === read) return day;
    } catch (error) {
      if (owns(this, editor) && editor.read === read) throw error;
    }
    return undefined;
  },
  async loadLatest() {
    const editor = editors.get(this);
    if (!editor || !owns(this, editor) || this.data.loading || this.data.busy || this.data.done) return;
    const retryMode = this.data.reloadMode || 'read';
    editor.detail = undefined;
    editor.selectedFoodId = undefined;
    editor.search.dispose();
    this.setData({ loading: true, blocked: true, reloadMode: '', canRetryFood: false, error: '', notice: '', detailLoading: false, selected: null, amount: '', keyword: '', search: initialSearch(), foodError: '' });
    try {
      const day = await this.readDay(editor);
      if (!day) return;
      if (day.nutritionSource === 'MANUAL') {
        this.setData({ error: '该日已有全天汇总，不能添加或修改逐餐记录。请返回首页切换日期。' });
        return;
      }
      const { id, date } = this.data;
      const stored = id ? undefined : attempts.get(editor.owner, date);
      if (id) {
        const meal = day.meals.find(meal => meal.id === id);
        if (!meal) { this.setData({ error: '该日没有这餐记录，可能已被删除。请返回首页查看其他记录。' }); return; }
        this.installMeal(editor, meal);
      } else {
        this.setData({ typeIndex: 0, localTime: '', timePickerValue: '12:00', rows: [] });
      }
      this.setData({ blocked: false, pending: !!stored,
        notice: stored ? '上次创建结果未确认。可用原提交重试，不会重复记餐。' : '' });
    } catch (error) { if (owns(this, editor)) this.setData({ reloadMode: retryMode, error: describeError(error) }); }
    finally { if (owns(this, editor)) this.setData({ loading: false }); }
  },
  installMeal(editor: Editor, meal: Meal) {
    editor.tag = mealTag(meal.version);
    this.setData({ typeIndex: mealTypes.findIndex(type => type.value === meal.mealType), localTime: meal.localTime ?? '', timePickerValue: meal.localTime?.slice(0, 5) ?? '12:00',
      rows: meal.items.map(item => ({ key: ++editor.nextRow, itemId: item.id, foodId: '', amount: String(item.amount),
        unit: item.unit, unitText: unitLabel(item.unit), name: item.snapshot.name })) });
  },
  canEdit() { return permitted() && this.data.ready && !this.data.loading && !this.data.busy && !this.data.blocked && !this.data.done && !this.data.pending; },
  changeType(event: WechatMiniprogram.CustomEvent<{value: string}>) {
    const index = Number(event.detail.value);
    if (this.canEdit() && mealTypes[index]) this.setData({ typeIndex: index });
  },
  changeTime(event: WechatMiniprogram.CustomEvent<{value: string}>) { if (this.canEdit()) this.setData({ localTime: event.detail.value, timePickerValue: event.detail.value }); },
  clearTime() { if (this.canEdit()) this.setData({ localTime: '', timePickerValue: '12:00' }); },
  inputRow(event: WechatMiniprogram.CustomEvent<{value: string}>) {
    if (!this.canEdit()) return;
    const key = Number(event.currentTarget.dataset.key);
    const index = this.data.rows.findIndex(row => row.key === key);
    if (index >= 0) this.setData({ [`rows[${index}].amount`]: event.detail.value });
  },
  removeRow(event: WechatMiniprogram.CustomEvent) {
    if (this.canEdit()) this.setData({ rows: this.data.rows.filter(row => row.key !== Number(event.currentTarget.dataset.key)) });
  },
  inputKeyword(event: WechatMiniprogram.CustomEvent<{value: string}>) {
    if (!this.canEdit()) return;
    const editor = editors.get(this);
    if (!editor) return;
    const keyword = event.detail.value;
    this.setData({ keyword });
    editor.search.setKeyword(keyword);
  },
  browseFoods() { if (this.canEdit()) editors.get(this)?.search.setKeyword(this.data.keyword); },
  moreFoods() { if (this.canEdit()) editors.get(this)?.search.loadMore(); },
  retryFoods() { if (this.canEdit()) editors.get(this)?.search.retry(); },
  async chooseFood(event: WechatMiniprogram.CustomEvent) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || !this.data.search.items.some(food => food.id === id)) return;
    await this.loadFoodDetail(id);
  },
  async retryFoodDetail() {
    const id = editors.get(this)?.selectedFoodId;
    if (id && this.data.canRetryFood) await this.loadFoodDetail(id);
  },
  async loadFoodDetail(id: string) {
    const editor = editors.get(this);
    if (!editor || !this.canEdit()) return;
    const detail = {};
    editor.selectedFoodId = id;
    editor.detail = detail;
    this.setData({ selected: null, amount: '', foodError: '', detailLoading: true, canRetryFood: false });
    try {
      const food = await nutrition.food(id);
      if (!owns(this, editor) || editor.detail !== detail) return;
      if (!food.active || (food.basisUnit !== 'G' && food.basisUnit !== 'ML')) {
        this.setData({ foodError: '该食品不可用，请选择其他食品。' });
        return;
      }
      this.setData({ selected: { ...food, unitText: unitLabel(food.basisUnit), fiberText: nutrient(food.fiberG, 'g'), sodiumText: nutrient(food.sodiumMg, 'mg') } });
    } catch (error) {
      if (!owns(this, editor) || editor.detail !== detail) return;
      const unavailable = error instanceof ApiError && (error.status === 404 || error.code === 'FOOD_NOT_FOUND');
      this.setData({ canRetryFood: !unavailable, foodError: unavailable
        ? '该食品已不可用，请选择其他食品。' : `无法读取食品详情。${describeError(error)}` });
    }
    finally { if (owns(this, editor) && editor.detail === detail) this.setData({ detailLoading: false }); }
  },
  inputAmount(event: WechatMiniprogram.CustomEvent<{value: string}>) { if (this.canEdit()) this.setData({ amount: event.detail.value }); },
  addFood() {
    const editor = editors.get(this);
    const { selected, rows, amount } = this.data;
    if (!editor || !selected || !this.canEdit()) return;
    if (rows.length >= 50) { this.setData({ foodError: '每餐最多 50 项。' }); return; }
    const row: Row = { key: ++editor.nextRow, itemId: '', foodId: selected.id, name: selected.name, amount,
      unit: selected.basisUnit, unitText: selected.unitText };
    try { mealPayload({ mealType: mealTypes[0].value, localTime: '', items: [row] }); }
    catch (error) { this.setData({ foodError: formError(error) }); return; }
    this.setData({ rows: [...rows, row], selected: null, amount: '', foodError: '', error: '' });
  },
  async save() {
    const editor = editors.get(this);
    const { date, id, pending, typeIndex, localTime, rows } = this.data;
    if (!editor || !owns(this, editor) || this.data.busy || this.data.loading || this.data.blocked || this.data.done) return;
    let attempt = id ? undefined : attempts.get(editor.owner, date);
    if (pending && !attempt) { await this.loadLatest(); return; }
    let payload;
    try { payload = attempt?.body ?? mealPayload({ mealType: mealTypes[typeIndex]?.value ?? '', localTime, items: rows }); }
    catch (error) { this.setData({ error: formError(error) }); return; }
    if (id && !editor.tag) return;
    this.setData({ busy: true, error: '', notice: '' });
    try {
      if (id) {
        await nutrition.updateMeal(date, id, payload, editor.tag!);
      } else {
        attempt ??= attempts.start(editor.owner, date, payload);
        await nutrition.createMeal(date, attempt.body, attempt.key);
        attempts.finish(attempt);
      }
      if (owns(this, editor)) this.completed('已保存餐次');
    } catch (error) {
      if (attempt && !uncertain(error)) attempts.finish(attempt);
      if (!owns(this, editor)) return;
      if (attempt && uncertain(error)) this.setData({ pending: true, error: '未收到确认。请重试原提交，避免重复记餐。' });
      else await this.writeError(editor, error);
    } finally { if (owns(this, editor)) this.setData({ busy: false }); }
  },
  confirmDelete() {
    const editor = editors.get(this);
    if (!editor || !this.data.id || !editor.tag || !this.canEdit()) return;
    this.setData({ busy: true });
    wx.showModal({ title: '删除这餐？', content: '该餐的所有餐项都会删除，不能撤销。', confirmText: '删除',
      success: result => { if (owns(this, editor)) { if (result.confirm) void this.deleteConfirmed(editor); else this.setData({ busy: false }); } },
      fail: () => { if (owns(this, editor)) this.setData({ busy: false }); },
    });
  },
  async deleteConfirmed(editor: Editor) {
    if (!owns(this, editor) || !editor.tag) return;
    this.setData({ error: '', notice: '' });
    try {
      await nutrition.deleteMeal(this.data.date, this.data.id, editor.tag);
      if (owns(this, editor)) this.completed('已删除餐次');
    } catch (error) { if (owns(this, editor)) await this.writeError(editor, error); }
    finally { if (owns(this, editor)) this.setData({ busy: false }); }
  },
  async writeError(editor: Editor, error: unknown) {
    const message = describeError(error);
    const status = error instanceof ApiError ? error.status : 0;
    this.setData({ pending: false, error: message });
    if (![404, 409, 412, 428].includes(status) && !(this.data.id && uncertain(error))) return;
    const recoverableFood = error instanceof ApiError && error.code === 'MEAL_FOOD_UNAVAILABLE';
    this.setData({ blocked: true, reloadMode: 'discard' });
    try {
      const day = await this.readDay(editor);
      if (!day) return;
      const latest = this.data.id ? day.meals.find(meal => meal.id === this.data.id) : undefined;
      if (day.nutritionSource === 'MANUAL') this.setData({ reloadMode: '', notice: '最新记录为全天汇总，不能写入逐餐记录。请返回首页切换日期。' });
      else if (this.data.id && !latest) this.setData({ reloadMode: '', notice: '最新记录中已无此餐。请返回首页查看。' });
      else if (recoverableFood && (!latest || mealTag(latest.version) === editor.tag)) {
        this.setData({ blocked: false, reloadMode: '', notice: '已刷新当日记录。请移除不可用食品后再试。' });
      } else {
        // Do not attach a fresh ETag to the stale draft. Replacing it requires an explicit user action.
        this.setData({ notice: latest ? `当前为版本 ${latest.version}，共 ${latest.items.length} 项。请重新加载后核对。`
          : `该日最新共有 ${day.meals.length} 餐。请核对后再操作。` });
      }
    } catch { if (owns(this, editor)) this.setData({ notice: '当日数据刷新失败，请重新加载。' }); }
  },
  completed(message: string) {
    this.setData({ done: true, pending: false, notice: message });
    this.back(); // Home's onShow fetches the new server snapshot, including NONE after the last delete.
  },
  back() {
    wx.navigateBack({ fail: () => wx.reLaunch({ url: `/${routes.home}` }) });
  },
});


