import { formError } from '../../ui/form-error';
import { ApiError } from '../../api/contract';
import { openLegal, exitSession, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { activities, describeError, ProfileDraft, profileDraft, profilePayload, sexes, shiftDate, zonedToday, zones } from '../../nutrition/model';
import { nutrition } from '../../nutrition/runtime';
import { isScreeningKey, ScreeningDraft, screeningPayload, screeningQuestions, screeningView } from '../../nutrition/screening';

const initial: ProfileDraft = { dateOfBirth: '', calculationSex: '', heightCm: '', currentWeightKg: '', targetWeightKg: '', activityLevel: '', timeZone: zones[0] };
const initialData = () => ({
  ready: false, initializing: false, formReady: false, profileLoading: false, profileReadError: '',
  draft: { ...initial }, sexLabels: ['请选择', ...sexes.map(item => item.label)],
  activityLabels: ['请选择', ...activities.map(item => item.label)], zones: [...zones] as string[],
  sexIndex: 0, activityIndex: 0, zoneIndex: 0, lastBirthDate: '', busy: false, saved: false, error: '', notice: '',
  screening: null as ReturnType<typeof screeningView> | null, screeningLoaded: false, screeningLoading: false,
  screeningReadError: '', screeningWriteError: '', screeningNotice: '', screeningBusy: false, screeningUnconfirmed: false,
  screeningQuestions, answers: {} as ScreeningDraft,
});

interface ProfileVisit {
  userId: string;
  initializing: boolean;
  unsubscribe?: () => void;
}
const visits = new WeakMap<object, ProfileVisit>();
function owns(page: object, visit: ProfileVisit) {
  const state = session.snapshot();
  return visits.get(page) === visit && state.phase === 'signed-in' && state.userId === visit.userId
    && state.profileInitializationRequired === visit.initializing;
}
const lastBirthDate = (zone: string) => shiftDate(zonedToday(zone) ?? '', -1) ?? '';
const canEdit = (data: ReturnType<typeof initialData>) => data.ready && data.formReady && !data.busy && !data.saved && !data.screeningBusy;
const canAnswer = (data: ReturnType<typeof initialData>) => canEdit(data) && !data.initializing && data.screeningLoaded
  && !data.screeningLoading && !data.screeningReadError && !data.screeningUnconfirmed;

type ValueEvent = WechatMiniprogram.CustomEvent<{ value: string }>;

Page({
  openLegal() { if (this.data.ready && !this.data.busy && !this.data.screeningBusy) openLegal(); },
  data: initialData(),
  onLoad() {
    const state = session.snapshot();
    if (state.phase !== 'signed-in') return;
    const visit: ProfileVisit = { userId: state.userId, initializing: state.profileInitializationRequired };
    visits.set(this, visit);
    visit.unsubscribe = session.subscribe(() => { if (!owns(this, visit)) this.clear(); });
    this.setData({ ready: true, initializing: visit.initializing, formReady: visit.initializing, lastBirthDate: lastBirthDate(initial.timeZone) });
    if (!visit.initializing) {
      void this.loadProfile();
      void this.loadScreening();
    }
  },
  onShow() { syncAuthRoute(); },
  async loadProfile() {
    const visit = visits.get(this);
    if (!visit || !owns(this, visit) || visit.initializing || this.data.profileLoading || this.data.formReady) return;
    this.setData({ profileLoading: true, profileReadError: '' });
    try {
      const draft = profileDraft(await nutrition.profile());
      if (!owns(this, visit)) return;
      const choices = [...new Set([...zones, draft.timeZone])];
      this.setData({ draft, zones: choices, zoneIndex: choices.indexOf(draft.timeZone),
        sexIndex: sexes.findIndex(item => item.value === draft.calculationSex) + 1,
        activityIndex: activities.findIndex(item => item.value === draft.activityLevel) + 1,
        lastBirthDate: lastBirthDate(draft.timeZone), formReady: true });
    } catch (error) {
      if (owns(this, visit)) {
        const missing = error instanceof ApiError && error.status === 404 && error.code === 'PROFILE_NOT_FOUND';
        this.setData({ profileReadError: missing ? '未找到个人档案，请重试。' : describeError(error) });
      }
    } finally {
      if (owns(this, visit)) this.setData({ profileLoading: false });
    }
  },
  changeBirth(event: ValueEvent) {
    if (canEdit(this.data)) this.setData({ 'draft.dateOfBirth': event.detail.value, notice: '' });
  },
  changeChoice(event: ValueEvent) {
    if (!canEdit(this.data)) return;
    const index = Number(event.detail.value);
    switch (event.currentTarget.dataset.field) {
      case 'sex': this.setData({ sexIndex: index, 'draft.calculationSex': sexes[index - 1]?.value ?? '', notice: '' }); break;
      case 'activity': this.setData({ activityIndex: index, 'draft.activityLevel': activities[index - 1]?.value ?? '', notice: '' }); break;
      case 'zone': {
        const zone = this.data.zones[index];
        if (zone) this.setData({ zoneIndex: index, 'draft.timeZone': zone, lastBirthDate: lastBirthDate(zone), notice: '' });
        break;
      }
    }
  },
  inputMeasure(event: ValueEvent) {
    if (!canEdit(this.data)) return;
    const field = event.currentTarget.dataset.field;
    if (field === 'heightCm' || field === 'currentWeightKg' || field === 'targetWeightKg') {
      this.setData({ [`draft.${field}`]: event.detail.value, notice: '' });
    }
  },
  async submit() {
    const visit = visits.get(this);
    if (!visit || !owns(this, visit) || !this.data.formReady || this.data.busy || this.data.screeningBusy) return;
    if (!this.data.saved) {
      let payload;
      try { payload = profilePayload(this.data.draft, zonedToday(this.data.draft.timeZone) ?? ''); }
      catch (error) { this.setData({ error: formError(error) }); return; }
      this.setData({ busy: true, error: '', notice: '' });
      try { await nutrition.saveProfile(payload); }
      catch (error) {
        if (owns(this, visit)) this.setData({ busy: false, error: describeError(error) });
        return;
      }
      if (!owns(this, visit)) return;
      this.setData({ saved: true });
    }
    this.setData({ busy: true, error: '' });
    try {
      const state = await session.me();
      syncAuthRoute();
      if (!state.profileInitializationRequired && !visit.initializing && owns(this, visit)) {
        this.setData({ busy: false, saved: false, notice: '档案已保存。' });
        return;
      }
    } catch { /* PUT succeeded; retry only the session sync. */ }
    if (owns(this, visit)) this.setData({ busy: false, error: '档案已保存，但尚未完成会话同步。请重试同步。' });
  },
  async loadScreening() {
    const visit = visits.get(this);
    if (!visit || !owns(this, visit) || visit.initializing || this.data.screeningLoading || this.data.screeningBusy) return;
    this.setData({ screeningLoading: true, screeningReadError: '' });
    try {
      const current = await nutrition.currentScreening();
      if (!owns(this, visit)) return;
      const updated = this.data.screeningUnconfirmed && (current?.version ?? 0) > (this.data.screening?.version ?? 0);
      this.setData({ screening: current && screeningView(current), screeningLoaded: true, screeningUnconfirmed: false,
        screeningWriteError: '', answers: updated ? {} : this.data.answers });
    } catch (error) {
      if (owns(this, visit)) this.setData({ screeningReadError: describeError(error) });
    } finally {
      if (owns(this, visit)) this.setData({ screeningLoading: false });
    }
  },
  changeAnswer(event: ValueEvent) {
    if (!canAnswer(this.data)) return;
    const { key } = event.currentTarget.dataset;
    const { value } = event.detail;
    if (isScreeningKey(key) && (value === 'yes' || value === 'no')) {
      this.setData({ [`answers.${key}`]: value === 'yes', screeningWriteError: '', screeningNotice: '' });
    }
  },
  async submitScreening() {
    const visit = visits.get(this);
    if (!visit || !owns(this, visit) || !canAnswer(this.data)) return;
    let payload;
    try { payload = screeningPayload(this.data.answers); }
    catch (error) { this.setData({ screeningWriteError: formError(error) }); return; }
    this.setData({ screeningBusy: true, screeningWriteError: '', screeningNotice: '' });
    try {
      const result = await nutrition.submitScreening(payload);
      if (owns(this, visit)) {
        const screening = screeningView(result);
        this.setData({ screening, answers: {}, screeningNotice: `已提交筛查：${screening.statusLabel}。原因和注意事项见上方结果。` });
      }
    } catch (error) {
      if (!owns(this, visit)) return;
      if (error instanceof ApiError && error.status === 409 && error.code === 'PROFILE_REQUIRED') {
        this.setData({ screeningWriteError: '请先保存个人档案，再提交筛查。' });
      } else if (error instanceof ApiError && (error.code === 'NETWORK_ERROR' || error.code === 'INVALID_RESPONSE' || error.status === 408 || error.status >= 500)) {
        // A successful POST creates a new version. Check the saved result before allowing another submission.
        this.setData({ screeningUnconfirmed: true, screeningWriteError: '未能确认提交结果。请先刷新筛查结果，再决定是否重新提交。' });
      } else {
        this.setData({ screeningWriteError: describeError(error) });
      }
    } finally {
      if (owns(this, visit)) this.setData({ screeningBusy: false });
    }
  },
  onUnload() { this.clear(); },
  clear() {
    visits.get(this)?.unsubscribe?.();
    visits.delete(this);
    this.setData(initialData());
  },
  logout() {
    if (!this.data.ready) return;
    this.clear();
    void exitSession();
  },
});
