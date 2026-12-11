import { formError } from '../../ui/form-error';
import { ApiError } from '../../api/contract';
import { routes, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { describeError } from '../../nutrition/model';
import { nutrition } from '../../nutrition/runtime';
import { intensities, MAX_TRAINING_MINUTES, TrainingPayload, trainingPayload, trainingTypes } from '../../training/model';
import { trainingWrites } from '../../training/runtime';
import { dateInRange, trackingDates } from '../../tracking/dates';
import { trackingOwner, TrackingAttempt, uncertainTrackingWrite } from '../../tracking/write';

interface Editor {
  owner: string;
  requestedDate: string;
  attempt?: TrackingAttempt<TrainingPayload>;
  unsubscribe?: () => void;
}
const editors = new WeakMap<object, Editor>();
const owns = (page: object, editor: Editor) => editors.get(page) === editor && trackingOwner() === editor.owner;
const initialData = () => ({ ready: false, loading: false, busy: false, pending: false, timeZone: '', today: '', firstDate: '', date: '',
  typeIndex: 0, intensityIndex: 0, durationMinutes: '', error: '' });
const pendingMessage = '未确认这笔训练是否已保存。请重试原提交，避免重复记录。';

Page({
  data: { ...initialData(), maxMinutes: MAX_TRAINING_MINUTES,
    typeLabels: ['请选择', ...trainingTypes.map(item => item.label)], intensityLabels: ['请选择', ...intensities.map(item => item.label)] },
  onLoad(options: Record<string, string | undefined>) {
    const owner = trackingOwner();
    if (!owner) return;
    const editor: Editor = { owner, requestedDate: options.date ?? '', attempt: trainingWrites.get(owner) };
    editors.set(this, editor);
    editor.unsubscribe = session.subscribe(() => { if (!owns(this, editor)) this.clear(); });
    this.setData({ ready: true });
    if (editor.attempt) this.showAttempt(editor.attempt);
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
    if (!editor || !owns(this, editor) || this.data.loading || editor.attempt) return;
    this.setData({ loading: true, error: '' });
    try {
      const { timeZone } = await nutrition.profile();
      if (!owns(this, editor)) return;
      const dates = trackingDates(timeZone);
      if (!dates) {
        this.setData({ error: '当前设备无法解析资料时区，无法确定训练日期。' });
        return;
      }
      const date = editor.requestedDate || dates.today;
      this.setData({ timeZone, ...dates, date: dateInRange(date, dates.firstDate, dates.today) ? date : '' });
      if (!this.data.date) this.setData({ error: '所选日期不在记录范围内，请重新选择日期。' });
    } catch (error) { if (owns(this, editor)) this.setData({ error: describeError(error) }); }
    finally { if (owns(this, editor)) this.setData({ loading: false }); }
  },
  showAttempt(attempt: TrackingAttempt<TrainingPayload>) {
    const { localDate, trainingType, durationMinutes, intensity } = attempt.body;
    this.setData({ pending: true, date: localDate, typeIndex: trainingTypes.findIndex(item => item.value === trainingType) + 1,
      intensityIndex: intensities.findIndex(item => item.value === intensity) + 1, durationMinutes: String(durationMinutes), error: pendingMessage });
  },
  canEdit() {
    const editor = editors.get(this);
    return !!editor && owns(this, editor) && !editor.attempt && !this.data.busy && !this.data.loading && !!this.data.today;
  },
  changeDate(event: WechatMiniprogram.CustomEvent<{value: string}>) {
    if (!this.canEdit()) return;
    const date = event.detail.value;
    const valid = dateInRange(date, this.data.firstDate, this.data.today);
    this.setData({ date: valid ? date : '', error: valid ? '' : '所选日期不在记录范围内，请重新选择日期。' });
  },
  changeType(event: WechatMiniprogram.CustomEvent<{value: string}>) {
    if (this.canEdit()) {
      const index = Number(event.detail.value);
      this.setData({ typeIndex: trainingTypes[index - 1] ? index : 0 });
    }
  },
  changeIntensity(event: WechatMiniprogram.CustomEvent<{value: string}>) {
    if (this.canEdit()) {
      const index = Number(event.detail.value);
      this.setData({ intensityIndex: intensities[index - 1] ? index : 0 });
    }
  },
  inputDuration(event: WechatMiniprogram.Input) {
    if (this.canEdit()) this.setData({ durationMinutes: event.detail.value });
  },
  async save() {
    const editor = editors.get(this);
    if (!editor || !owns(this, editor) || this.data.busy || this.data.loading) return;
    let attempt = editor.attempt ?? trainingWrites.get(editor.owner);
    if (attempt && !editor.attempt) this.showAttempt(attempt);
    if (!attempt) {
      const { timeZone, date, typeIndex, durationMinutes, intensityIndex } = this.data;
      const dates = trackingDates(timeZone);
      if (!dates) return;
      this.setData(dates);
      try {
        const body = trainingPayload({ localDate: date, durationMinutes, trainingType: trainingTypes[typeIndex - 1]?.value ?? '',
          intensity: intensities[intensityIndex - 1]?.value ?? '' }, dates.today);
        attempt = trainingWrites.start(editor.owner, body);
      } catch (error) { this.setData({ error: formError(error) }); return; }
    }
    editor.attempt = attempt;
    this.setData({ busy: true, error: '' });
    try {
      await trainingWrites.submit(attempt);
      if (!owns(this, editor)) return;
      wx.showToast({ title: `已保存 ${attempt.body.localDate} 的训练`, icon: 'none' });
      this.back();
    } catch (error) {
      if (!owns(this, editor)) return;
      if (uncertainTrackingWrite(error)) this.showAttempt(attempt);
      else {
        editor.attempt = undefined;
        editor.requestedDate = attempt.body.localDate;
        const message = error instanceof ApiError && error.code === 'TRACKING_IDEMPOTENCY_CONFLICT'
          ? '提交发生冲突。请返回核对当日记录后再提交。' : describeError(error);
        this.setData({ pending: false, error: '' });
        // A reopened pending form skips the profile read until its original outcome is known.
        if (!this.data.today) await this.loadDates();
        if (owns(this, editor)) this.setData({ error: [message, this.data.error].filter(Boolean).join(' ') });
      }
    } finally { if (owns(this, editor)) this.setData({ busy: false }); }
  },
  back() {
    wx.navigateBack({ fail: () => { if (trackingOwner()) wx.reLaunch({ url: `/${routes.home}` }); else syncAuthRoute(); } });
  },
});
