import { ApiError } from '../../api/contract';
import { assessmentError, createHbtiApi, Definition, isNotFound, keepsSubmission, presentResult, ResultView, Submission } from '../../assessment/api';
import { exitSession, routes, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { trackingOwner } from '../../tracking/write';

const hbti = createHbtiApi(options => session.request(options));
interface Scope {
  owner: string;
  definition?: Definition;
  attempt?: { body: Submission; key: string };
  unsubscribe?: () => void;
}
const pages = new WeakMap<object, Scope>();
const owns = (page: object, scope: Scope) => pages.get(page) === scope && trackingOwner() === scope.owner;
let sequence = 0;
const key = () => `mp-hbti-${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2)}`;
type Stage = 'idle' | 'loading' | 'error' | 'survey' | 'result';
const blankSurvey = () => ({ name: '', limitation: '', questions: [] as { key: string; title: string; hint: string; answer: number | null }[], scale: [] as number[], answered: 0 });
const initialData = () => ({ ...blankSurvey(), stage: 'idle' as Stage, result: null as ResultView | null,
  error: '', pending: false, retrySubmission: false, fromPlan: false });

Page({
  data: initialData(),
  onLoad() {
    const owner = trackingOwner();
    if (!owner) return;
    const scope: Scope = { owner };
    pages.set(this, scope);
    scope.unsubscribe = session.subscribe(() => { if (!owns(this, scope)) this.clear(); });
  },
  onShow() {
    syncAuthRoute();
    if (this.data.stage !== 'idle' || !pages.has(this)) return;
    const stack = getCurrentPages();
    this.setData({ fromPlan: stack[stack.length - 2]?.route === routes.plan });
    void this.load();
  },
  onUnload() { this.clear(); },
  clear() {
    const scope = pages.get(this);
    scope?.unsubscribe?.();
    if (scope) { scope.attempt = undefined; scope.definition = undefined; }
    pages.delete(this);
    this.setData(initialData());
  },
  async load() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || !['idle', 'error'].includes(this.data.stage)) return;
    this.setData({ stage: 'loading', error: '' });
    try {
      const result = await hbti.current();
      if (!owns(this, scope)) return;
      if (!result) {
        await this.loadSurvey(scope);
        return;
      }
      const definition = await hbti.definition(result.definitionVersion).catch(error => {
        if (isNotFound(error, 'ASSESSMENT_DEFINITION_NOT_FOUND')) return null;
        throw error;
      });
      if (owns(this, scope)) this.showResult(presentResult(result, definition));
    } catch (error) {
      if (owns(this, scope)) this.setData({ stage: 'error', error: assessmentError(error) });
    }
  },
  async loadSurvey(scope: Scope) {
    const definition = await hbti.definition();
    if (!owns(this, scope)) return;
    scope.definition = definition;
    this.setData({ stage: 'survey', name: definition.name, limitation: definition.limitation, scale: definition.scale,
      questions: definition.items.map(item => ({ ...item, answer: null })), answered: 0 });
  },
  async retake() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || this.data.stage !== 'result') return;
    this.setData({ stage: 'loading', error: '' });
    try {
      await this.loadSurvey(scope);
    } catch (error) {
      if (owns(this, scope)) this.setData({ stage: 'result', error: assessmentError(error) });
    }
  },
  chooseAnswer(event: WechatMiniprogram.RadioGroupChange) {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || this.data.stage !== 'survey' || this.data.pending || scope.attempt) return;
    const index = event.currentTarget.dataset.index;
    const value = Number(event.detail.value);
    if (!Number.isInteger(index) || !this.data.questions[index] || !scope.definition?.scale.includes(value) || String(value) !== event.detail.value) return;
    const missing = this.data.questions[index].answer === null;
    this.setData({ [`questions[${index}].answer`]: value, answered: this.data.answered + Number(missing), error: '' });
  },
  async submit() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || !scope.definition || this.data.stage !== 'survey' || this.data.pending) return;
    const { questions } = this.data;
    if (!scope.attempt) {
      const answers = questions.flatMap(({ key: itemKey, answer: value }) => value === null ? [] : [{ itemKey, value }]);
      if (answers.length !== scope.definition.items.length || answers.some(answer => !scope.definition?.scale.includes(answer.value))) {
        this.setData({ error: '请回答全部题目后再提交。' });
        return;
      }
      scope.attempt = { body: { definitionVersion: scope.definition.version, answers }, key: key() };
    }
    this.setData({ pending: true, error: '' });
    try {
      const { result } = await hbti.submit(scope.attempt.body, scope.attempt.key);
      if (!owns(this, scope)) return;
      const view = presentResult(result, scope.definition);
      scope.attempt = scope.definition = undefined;
      this.showResult(view);
    } catch (error) {
      if (!owns(this, scope)) return;
      if (!keepsSubmission(error)) scope.attempt = undefined;
      if (isNotFound(error, 'ASSESSMENT_DEFINITION_NOT_FOUND') || (error instanceof ApiError && error.code === 'IDEMPOTENCY_CONFLICT')) {
        scope.definition = undefined;
        this.setData({ ...blankSurvey(), stage: 'error', result: null });
      }
      this.setData({ error: assessmentError(error, true), retrySubmission: !!scope.attempt });
    } finally {
      if (owns(this, scope)) this.setData({ pending: false });
    }
  },
  showResult(result: ResultView) {
    this.setData({ ...blankSurvey(), stage: 'result', result, retrySubmission: false, error: '' });
    if (this.data.fromPlan) this.getOpenerEventChannel?.()?.emit?.('hbtiReady');
  },
  returnToPlan() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || !this.data.fromPlan || this.data.stage !== 'result') return;
    wx.navigateBack({ fail: () => { if (owns(this, scope)) this.setData({ error: '无法返回方案页，请重试。' }); } });
  },
  logout() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope)) return;
    this.clear();
    void exitSession();
  },
});
