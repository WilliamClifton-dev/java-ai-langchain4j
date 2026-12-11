import { exitSession, routes, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { Day, describeError, mealLabel, shiftDate } from '../../nutrition/model';
import { nutrition } from '../../nutrition/runtime';
import { ActivePlan, planError } from '../../review/model';
import { reviews } from '../../review/runtime';
import { dailySummary, dailyWrites } from '../../tracking/daily';
import { dailyKinds, dailyOutcomeEvent, isDailyKind, isDailyOutcome } from '../../tracking/daily-model';
import { dateInRange, trackingDates } from '../../tracking/dates';
import { trackingOwner } from '../../tracking/write';
import { trainingWrites } from '../../training/runtime';

interface History {
  owner: string;
  selectedDate: string;
  attemptedDate?: string;
  load?: object;
  planLoad?: object;
  unsubscribe?: () => void;
}
const histories = new WeakMap<object, History>();
const owns = (page: object, history: History) => histories.get(page) === history && trackingOwner() === history.owner;
const initialData = () => ({ ready: false, loading: false, timeZone: '', date: '', today: '', firstDate: '',
  day: null as Day | null, meals: [] as { id: string; title: string; time: string; count: number; energy: number }[], error: '',
  summaryLoading: false, summaryError: '', trainingMinutes: null as number | null,
  trainingRows: [] as Awaited<ReturnType<typeof dailySummary>>['trainingRows'], trainingPending: false,
  metricRows: null as Awaited<ReturnType<typeof dailySummary>>['metricRows'], summaryReady: false,
  plan: null as ActivePlan | null, planState: 'loading' as 'loading' | 'ready' | 'empty' | 'error', planError: '',
  metricsPending: false, manualPending: false, notice: '', noticeError: false });

Page({
  data: initialData(),
  onLoad(options: Record<string, string | undefined> = {}) {
    const owner = trackingOwner();
    if (!owner) return;
    const date = options.date ?? '';
    const history: History = { owner, selectedDate: shiftDate(date, 0) ? date : '' };
    histories.set(this, history);
    history.unsubscribe = session.subscribe(() => { if (!owns(this, history)) this.clear(); });
  },
  onShow() {
    const history = histories.get(this);
    syncAuthRoute();
    if (!history || !owns(this, history)) return;
    this.setData({ ready: true });
    void this.load(history.selectedDate);
    void this.loadPlan();
  },
  onHide() {
    const history = histories.get(this);
    if (!history) return;
    history.load = undefined;
    history.planLoad = undefined;
  },
  onUnload() { this.clear(); },
  clear() {
    histories.get(this)?.unsubscribe?.();
    histories.delete(this);
    this.setData(initialData());
  },
  async loadPlan() {
    const history = histories.get(this);
    if (!history || !owns(this, history) || history.planLoad) return;
    const load = {};
    history.planLoad = load;
    const current = () => owns(this, history) && history.planLoad === load;
    this.setData({ plan: null, planState: 'loading', planError: '' });
    try {
      const plan = await reviews.activePlan();
      if (current()) this.setData({ plan, planState: plan ? 'ready' : 'empty' });
    } catch (error) {
      if (current()) this.setData({ planState: 'error', planError: planError(error) });
    } finally {
      if (current()) history.planLoad = undefined;
    }
  },
  async load(date: string) {
    const history = histories.get(this);
    if (!history || !owns(this, history) || !this.data.ready) return;
    // Keep the explicit date even when a profile or summary request fails.
    history.attemptedDate = date;
    const load = {};
    history.load = load;
    const current = () => history.load === load && owns(this, history);
    const previous = this.data;
    const requested = date || previous.today;
    this.setData({ day: null, meals: [], loading: true, error: '',
      trainingMinutes: null, trainingRows: [], summaryLoading: true, summaryError: '', metricRows: null, summaryReady: false,
      trainingPending: !!trainingWrites.get(history.owner), metricsPending: !!dailyWrites.metrics.get(history.owner),
      manualPending: !!dailyWrites.manual.get(history.owner),
      date: dateInRange(requested, previous.firstDate, previous.today) ? requested : previous.date });
    let selected: string;
    try {
      const { timeZone } = await nutrition.profile();
      if (!current()) return;
      const dates = trackingDates(timeZone);
      if (!dates) {
        this.setData({ timeZone, today: '', firstDate: '', date: '', loading: false, summaryLoading: false,
          error: '当前设备无法解析资料时区，无法确定记录日期。' });
        return;
      }
      const zoneChanged = !!previous.timeZone && previous.timeZone !== timeZone;
      if (zoneChanged) history.selectedDate = '';
      selected = zoneChanged ? dates.today : date || dates.today;
      if (!dateInRange(selected, dates.firstDate, dates.today)) {
        this.setData({ timeZone, ...dates, date: '', loading: false, summaryLoading: false,
          error: '所选日期已超出记录范围，请重新选择日期。' });
        return;
      }
      history.attemptedDate = selected;
      this.setData({ timeZone, date: selected, ...dates });
    } catch (error) {
      if (current()) this.setData({ loading: false, summaryLoading: false, error: describeError(error) });
      return;
    }
    // Keep the meal source/details and the daily summary independently usable on a partial failure.
    await Promise.all([
      nutrition.day(selected).then(day => {
        if (current()) this.setData({ day, loading: false, meals: day.meals.map(meal => ({
          id: meal.id, title: mealLabel(meal.mealType), time: meal.localTime?.slice(0, 5) ?? '未指定时间',
          count: meal.items.length, energy: meal.subtotal.energyKcal,
        })) });
      }).catch(error => { if (current()) this.setData({ loading: false, error: describeError(error) }); }),
      dailySummary(selected).then(summary => {
        if (current()) this.setData({ ...summary, summaryLoading: false, summaryReady: true });
      }).catch(error => { if (current()) this.setData({ summaryLoading: false, summaryError: describeError(error) }); }),
    ]);
  },
  selectDate(date: string) {
    const history = histories.get(this);
    if (!history || !owns(this, history)) return;
    history.selectedDate = date;
    this.setData({ notice: '', noticeError: false });
    return this.load(date);
  },
  changeDate(event: WechatMiniprogram.CustomEvent<{value: string}>) { return this.selectDate(event.detail.value); },
  retry() { return this.load(histories.get(this)?.attemptedDate ?? ''); },
  goToday() { return this.selectDate(''); },
  openMeal(event: WechatMiniprogram.CustomEvent) {
    const { day, date, loading } = this.data;
    if (!this.data.ready || !trackingOwner() || loading || !day || !date || day.nutritionSource === 'MANUAL') return;
    const id = event.currentTarget.dataset.id;
    if (id && !day.meals.some(meal => meal.id === id)) return;
    wx.navigateTo({ url: `/${routes.meal}?date=${encodeURIComponent(date)}${id ? `&id=${encodeURIComponent(id)}` : ''}`,
      fail: () => wx.showToast({ title: '无法打开餐次，请重试', icon: 'none' }) });
  },
  openDaily(event: WechatMiniprogram.CustomEvent) {
    const history = histories.get(this);
    const kind = event.currentTarget.dataset.kind;
    if (!history || !owns(this, history) || !this.data.ready || !isDailyKind(kind)) return;
    const { date, metricRows, summaryReady, day } = this.data;
    const pending = dailyWrites[kind].get(history.owner);
    const canCreate = kind === 'metrics' ? summaryReady && metricRows === null : day?.nutritionSource === 'NONE';
    if (!pending && (!date || !canCreate)) return;
    const requested = pending?.body.localDate ?? date;
    // https://developers.weixin.qq.com/miniprogram/dev/api/route/wx.navigateTo.html
    wx.navigateTo({ url: `/${routes.daily}?kind=${kind}&date=${encodeURIComponent(requested)}`,
      events: { [dailyOutcomeEvent]: (savedDate: unknown, outcome: unknown) => {
        if (!owns(this, history) || typeof savedDate !== 'string' || !shiftDate(savedDate, 0) || !isDailyOutcome(outcome)) return;
        // onShow refreshes both source and summary for the actual date submitted in the editor.
        history.selectedDate = savedDate;
        this.setData({ notice: outcome === 'conflict' ? dailyKinds[kind].conflict : `已保存${dailyKinds[kind].title}。`, noticeError: outcome === 'conflict' });
      } },
      fail: () => wx.showToast({ title: '无法打开记录页，请重试', icon: 'none' }) });
  },
  openProfile() {
    const history = histories.get(this);
    if (!history || !owns(this, history) || !this.data.ready) return;
    wx.navigateTo({ url: `/${routes.profile}`,
      fail: () => wx.showToast({ title: '无法打开个人档案，请重试', icon: 'none' }) });
  },
  openHbti() {
    const history = histories.get(this);
    if (!history || !owns(this, history) || !this.data.ready) return;
    wx.navigateTo({ url: `/${routes.hbti}`,
      fail: () => wx.showToast({ title: '无法打开 HBTI 测评，请重试', icon: 'none' }) });
  },
  openPlan() {
    const history = histories.get(this);
    if (!history || !owns(this, history) || !this.data.ready || this.data.planState !== 'empty') return;
    wx.navigateTo({ url: `/${routes.plan}`,
      fail: () => wx.showToast({ title: '无法打开方案页，请重试', icon: 'none' }) });
  },
  openReview() {
    if (!this.data.ready || !trackingOwner()) return;
    wx.navigateTo({ url: `/${routes.review}`,
      fail: () => wx.showToast({ title: '无法打开每周复盘，请重试', icon: 'none' }) });
  },
  openCoach() {
    if (!this.data.ready || !trackingOwner()) return;
    wx.navigateTo({ url: `/${routes.coach}`,
      fail: () => wx.showToast({ title: '无法打开 AI 教练，请重试', icon: 'none' }) });
  },
  openTraining() {
    const owner = trackingOwner();
    const { ready, date } = this.data;
    if (!owner || !ready) return;
    wx.navigateTo({ url: `/${routes.training}${date ? `?date=${encodeURIComponent(date)}` : ''}`,
      fail: () => wx.showToast({ title: '无法打开训练记录，请重试', icon: 'none' }) });
  },
  logout() {
    if (!this.data.ready) return;
    this.clear();
    void exitSession();
  },
});
