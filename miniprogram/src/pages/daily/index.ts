import { formError } from '../../ui/form-error';
import { ApiError } from '../../api/contract';
import { routes, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { describeError } from '../../nutrition/model';
import { nutrition } from '../../nutrition/runtime';
import { dailyBlock, dailyWrites } from '../../tracking/daily';
import { DailyDraft, DailyField, DailyKind, DailyOutcome, DailyPayload, dailyFields, dailyKinds, dailyOutcomeEvent, dailyPayload, isDailyKind } from '../../tracking/daily-model';
import { dateInRange, trackingDates } from '../../tracking/dates';
import { trackingOwner, TrackingAttempt, uncertainTrackingWrite } from '../../tracking/write';

type Attempt = TrackingAttempt<DailyPayload>;
interface Editor {
  owner: string;
  kind: DailyKind;
  requestedDate: string;
  read?: object;
  attempt?: Attempt;
  unsubscribe?: () => void;
}
const editors = new WeakMap<object, Editor>();
const owns = (page: object, editor: Editor) => editors.get(page) === editor && trackingOwner() === editor.owner;
const initialData = () => ({ ready: false, title: '', manual: false, loading: false, checking: false, dateAvailable: false, busy: false, done: false, pending: false,
  timeZone: '', today: '', firstDate: '', date: '', blocked: '', error: '', fields: [] as readonly DailyField[], draft: {} as DailyDraft });
const pendingMessage = '尚未确认这笔记录是否已保存。请重试原提交，避免重复记录。';

Page({
  data: initialData(),
  onLoad(options: Record<string, string | undefined>) {
    const owner = trackingOwner();
    if (!owner) return;
    const kind = options.kind;
    if (!isDailyKind(kind)) { this.setData({ ready: true, error: '记录入口无效，请返回首页重新打开。' }); return; }
    const editor: Editor = { owner, kind, requestedDate: options.date ?? '', attempt: dailyWrites[kind].get(owner) };
    editors.set(this, editor);
    editor.unsubscribe = session.subscribe(() => { if (!owns(this, editor)) this.clear(); });
    this.setData({ ready: true, title: dailyKinds[kind].title, fields: dailyFields[kind], manual: kind === 'manual' });
    if (editor.attempt) this.showAttempt(editor, editor.attempt);
    else void this.loadDates();
  },
  onShow() { syncAuthRoute(); },
  onUnload() { this.clear(); },
  clear() {
    editors.get(this)?.unsubscribe?.();
    editors.delete(this);
    this.setData(initialData());
  },
  async loadDates() {
    const editor = editors.get(this);
    if (!editor || !owns(this, editor) || this.data.loading || editor.attempt || this.data.done) return;
    editor.read = undefined;
    this.setData({ loading: true, checking: false, dateAvailable: false, error: '' });
    try {
      const { timeZone } = await nutrition.profile();
      if (!owns(this, editor)) return;
      const dates = trackingDates(timeZone);
      if (!dates) { this.setData({ error: '当前设备无法解析资料时区，无法确定记录日期。' }); return; }
      this.setData({ timeZone, ...dates });
    } catch (error) {
      if (owns(this, editor)) this.setData({ error: describeError(error) });
      return;
    } finally { if (owns(this, editor)) this.setData({ loading: false }); }
    await this.checkDate(editor, editor.requestedDate || this.data.today);
  },
  async checkDate(editor: Editor, date: string) {
    editor.requestedDate = date;
    const read = {};
    editor.read = read;
    const current = () => owns(this, editor) && editor.read === read;
    if (!dateInRange(date, this.data.firstDate, this.data.today)) {
      this.setData({ date: '', checking: false, dateAvailable: false, blocked: '', error: '所选日期不在记录范围内，请重新选择日期。' });
      return;
    }
    this.setData({ date, checking: true, dateAvailable: false, blocked: '', error: '' });
    try {
      const blocked = await dailyBlock(editor.kind, date);
      if (!current()) return;
      this.setData({ blocked, dateAvailable: !blocked });
    } catch (error) { if (current()) this.setData({ error: describeError(error) }); }
    finally { if (current()) this.setData({ checking: false }); }
  },
  changeDate(event: WechatMiniprogram.CustomEvent<{value: string}>) {
    const editor = editors.get(this);
    if (!editor || !owns(this, editor) || editor.attempt || this.data.loading || this.data.busy || this.data.done || !this.data.today) return;
    return this.checkDate(editor, event.detail.value);
  },
  canEdit(editor: Editor) {
    return owns(this, editor) && !editor.attempt && !this.data.busy && !this.data.done && !this.data.loading && !this.data.checking
      && this.data.dateAvailable;
  },
  inputValue(event: WechatMiniprogram.CustomEvent<{value: string}>) {
    const editor = editors.get(this);
    const field = event.currentTarget.dataset.field;
    if (!editor || !this.canEdit(editor) || !dailyFields[editor.kind].some(option => option.key === field)) return;
    this.setData({ [`draft.${field}`]: event.detail.value });
  },
  showAttempt(editor: Editor, attempt: Attempt) {
    editor.attempt = attempt;
    const draft: DailyDraft = {};
    for (const { key } of dailyFields[editor.kind]) {
      const value = attempt.body[key];
      if (value !== undefined) draft[key] = String(value);
    }
    this.setData({ date: attempt.body.localDate, draft, pending: true, error: pendingMessage });
  },
  async save() {
    const editor = editors.get(this);
    if (!editor || !owns(this, editor) || this.data.busy || this.data.done || this.data.loading || this.data.checking) return;
    const writes = dailyWrites[editor.kind];
    let attempt = editor.attempt;
    if (!attempt) {
      attempt = writes.get(editor.owner);
      if (attempt) this.showAttempt(editor, attempt);
    }
    if (!attempt) {
      if (!this.canEdit(editor)) return;
      const dates = trackingDates(this.data.timeZone);
      if (!dates) return;
      this.setData(dates);
      try { attempt = writes.start(editor.owner, dailyPayload(editor.kind, this.data.date, this.data.draft, dates.today)); }
      catch (error) { this.setData({ error: formError(error) }); return; }
    }
    editor.attempt = attempt;
    this.setData({ busy: true, error: '' });
    try {
      await writes.submit(attempt);
      if (owns(this, editor)) this.finish(editor, attempt.body.localDate, 'saved');
    } catch (error) {
      if (!owns(this, editor)) return;
      if (uncertainTrackingWrite(error)) this.showAttempt(editor, attempt);
      else {
        editor.attempt = undefined;
        if (error instanceof ApiError && error.status === 409 && error.code === 'TRACKING_DATE_CONFLICT') {
          this.finish(editor, attempt.body.localDate, 'conflict');
          return;
        }
        const message = error instanceof ApiError && error.code === 'TRACKING_IDEMPOTENCY_CONFLICT'
          ? '提交发生冲突，请核对当日记录后再提交。' : describeError(error);
        const wasPending = this.data.pending;
        this.setData({ pending: false, error: '' });
        if (wasPending) {
          editor.requestedDate = attempt.body.localDate;
          if (this.data.today) await this.checkDate(editor, editor.requestedDate);
          else await this.loadDates();
        }
        if (owns(this, editor)) this.setData({ error: [message, this.data.error].filter(Boolean).join(' ') });
      }
    } finally { if (owns(this, editor)) this.setData({ busy: false }); }
  },
  finish(editor: Editor, date: string, outcome: DailyOutcome) {
    this.setData({ done: true, pending: false, draft: {}, dateAvailable: false,
      error: outcome === 'conflict' ? dailyKinds[editor.kind].conflict : '' });
    this.getOpenerEventChannel()?.emit?.(dailyOutcomeEvent, date, outcome);
    this.backToHome(editor, date, outcome);
  },
  back() { this.backToHome(editors.get(this)); },
  backToHome(editor?: Editor, date?: string, outcome?: DailyOutcome) {
    wx.navigateBack({ fail: () => {
      if (!trackingOwner() || (editor && !owns(this, editor))) { syncAuthRoute(); return; }
      const url = `/${routes.home}${date ? `?date=${encodeURIComponent(date)}` : ''}`;
      // A direct entry has no opener to present the outcome; show it on the refreshed home page.
      wx.reLaunch({ url, success: () => {
        if (editor && trackingOwner() === editor.owner && outcome === 'conflict') {
          wx.showModal({ title: '记录未保存', content: dailyKinds[editor.kind].conflict, showCancel: false });
        } else if (editor && trackingOwner() === editor.owner && outcome === 'saved') wx.showToast({ title: '已保存', icon: 'success' });
      } });
    } });
  },
});
