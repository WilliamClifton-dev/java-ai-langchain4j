import { exitSession, routes, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { createPlanApi, transitionMayHaveRun } from '../../planning/api';
import { Goal, isGoal, planGoals, planLimitation, PlanVersion, planWriteError, uncertainPlanWrite } from '../../planning/model';
import { trackingOwner } from '../../tracking/write';

const plans = createPlanApi(options => session.request(options));
interface Scope {
  owner: string;
  draftKey?: string;
  activationKey?: string;
  readBeforeTransition?: boolean;
  openingAssessment?: boolean;
  unsubscribe?: () => void;
}
const pages = new WeakMap<object, Scope>();
const owns = (page: object, scope: Scope) => pages.get(page) === scope && trackingOwner() === scope.owner;
let sequence = 0;
const key = (operation: 'draft' | 'activation') => `mp-plan-${operation}-${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2)}`;
const initialData = () => ({ ready: false, goal: 'LOSS' as Goal, goals: planGoals, limitation: planLimitation,
  version: null as PlanVersion | null, pending: false, retryDraft: false, openingHome: false, offerProfile: false, offerAssessment: false, needsRestart: false, error: '' });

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
    const scope = pages.get(this);
    if (scope && owns(this, scope)) {
      scope.openingAssessment = false;
      this.setData({ ready: true });
    }
  },
  onUnload() { this.clear(); },
  clear() {
    pages.get(this)?.unsubscribe?.();
    pages.delete(this);
    this.setData(initialData());
  },
  chooseGoal(event: WechatMiniprogram.TouchEvent) {
    const scope = pages.get(this);
    const goal = event.currentTarget.dataset.goal;
    if (!scope || !owns(this, scope) || !this.data.ready || this.data.pending || this.data.version || scope.draftKey || !isGoal(goal)) return;
    this.setData({ goal, error: '', offerProfile: false, offerAssessment: false, needsRestart: false });
  },
  restart() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || !this.data.ready || this.data.pending || !this.data.needsRestart) return;
    scope.draftKey = scope.activationKey = undefined;
    scope.readBeforeTransition = false;
    this.setData({ version: null, error: '', retryDraft: false, offerProfile: false, offerAssessment: false, needsRestart: false });
  },
  async advance() {
    const scope = pages.get(this);
    let { version } = this.data;
    if (!scope || !owns(this, scope) || !this.data.ready || this.data.pending || this.data.needsRestart || version?.status === 'ACTIVE') return;
    const before = version;
    this.setData({ pending: true, error: '', offerProfile: false, offerAssessment: false });
    try {
      if (!version) {
        scope.draftKey ??= key('draft');
        version = await plans.draft(this.data.goal, scope.draftKey);
      } else if (version.status === 'DRAFT' || version.status === 'VALIDATED') {
        const from = version.status;
        if (scope.readBeforeTransition) {
          version = await plans.detail(version);
          if (!owns(this, scope)) return;
        }
        if (version.status === from) {
          scope.readBeforeTransition = true;
          version = await plans.transition(version, from === 'DRAFT' ? 'validation' : 'confirmation');
        }
        scope.readBeforeTransition = false;
      } else if (version.status === 'CONFIRMED') {
        scope.activationKey ??= key('activation');
        try {
          version = await plans.activate(version, scope.activationKey);
        } catch (error) {
          if (!transitionMayHaveRun(error) || !owns(this, scope)) throw error;
          const latest = await plans.detail(version);
          if (latest.status !== 'ACTIVE' && latest.status !== 'REPLACED') throw error;
          version = latest;
        }
      }
      if (!owns(this, scope)) return;
      this.setData({ version, retryDraft: false, needsRestart: version.status === 'REPLACED', pending: false });
      if (version.status === 'ACTIVE') this.returnHome();
    } catch (error) {
      if (!owns(this, scope)) return;
      const uncertain = uncertainPlanWrite(error);
      if (!before && !uncertain) scope.draftKey = undefined;
      if (before?.status === 'DRAFT' || before?.status === 'VALIDATED') {
        scope.readBeforeTransition = (scope.readBeforeTransition && uncertain) || transitionMayHaveRun(error);
      }
      this.setData({ ...planWriteError(error, !!before), retryDraft: !before && uncertain });
    } finally {
      if (owns(this, scope)) this.setData({ pending: false });
    }
  },
  openAssessment() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || !this.data.offerAssessment || this.data.pending || this.data.openingHome || scope.openingAssessment) return;
    scope.openingAssessment = true;
    wx.navigateTo({ url: `/${routes.hbti}`,
      events: { hbtiReady: () => {
        if (owns(this, scope)) this.setData({ offerAssessment: false, error: '' });
      } },
      fail: () => {
        if (!owns(this, scope)) return;
        scope.openingAssessment = false;
        wx.showToast({ title: '无法打开 HBTI 测评，请重试', icon: 'none' });
      } });
  },
  openProfile() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || !this.data.offerProfile || this.data.pending) return;
    // Profile editing is owned by the existing home-to-profile route; return there first.
    this.goHome();
  },
  returnHome() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || this.data.version?.status !== 'ACTIVE') return;
    this.goHome();
  },
  goHome() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope) || this.data.openingHome) return;
    this.setData({ openingHome: true });
    const stack = getCurrentPages();
    const home = stack.map(page => page.route).lastIndexOf(routes.home);
    const relaunch = () => {
      if (!owns(this, scope)) return;
      wx.reLaunch({ url: `/${routes.home}`, fail: () => {
        if (owns(this, scope)) this.setData({ openingHome: false, error: '无法返回首页，请重试。' });
      } });
    };
    if (home < 0 || home === stack.length - 1) relaunch();
    else wx.navigateBack({ delta: stack.length - home - 1, fail: relaunch });
  },
  logout() {
    const scope = pages.get(this);
    if (!scope || !owns(this, scope)) return;
    this.clear();
    void exitSession();
  },
});
