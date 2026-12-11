import { ApiError } from '../../api/contract';
import { syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { createCoachApi } from '../../coach/api';
import {
  CoachAvailability, CoachTurn, coachScenes, coachSendError, maxCoachMessageLength, maxVisibleTurns, validCoachMessage,
} from '../../coach/model';

const coach = createCoachApi(options => session.request(options));
interface PageScope {
  owner: string;
  conversationId?: string;
  nextTurn: number;
  unsubscribe?: () => void;
}
const scopes = new WeakMap<object, PageScope>();
const coachOwner = () => {
  const state = session.snapshot();
  return state.phase === 'signed-in' && !state.profileInitializationRequired ? state.userId : undefined;
};
const owns = (page: object, scope: PageScope) => scopes.get(page) === scope && coachOwner() === scope.owner;
const initialData = () => ({
  ready: false, availability: 'idle' as CoachAvailability, sceneIndex: 0, draft: '', hasMessage: false,
  turns: [] as CoachTurn[], pending: false, error: '',
});

function createConversationId(): Promise<string> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new ApiError('COACH_ID_UNAVAILABLE', 'Could not start a coach conversation'));
    if (typeof wx.getRandomValues !== 'function') return fail();
    wx.getRandomValues({
      length: 16,
      success({ randomValues }) {
        if (!(randomValues instanceof ArrayBuffer) || randomValues.byteLength !== 16) return fail();
        resolve(`mp-${Array.from(new Uint8Array(randomValues), byte => byte.toString(16).padStart(2, '0')).join('')}`);
      },
      fail,
    });
  });
}

Page({
  data: { ...initialData(), scenes: coachScenes, maxMessageLength: maxCoachMessageLength },
  onLoad() {
    const owner = coachOwner();
    if (!owner) return;
    const scope: PageScope = { owner, nextTurn: 0 };
    scopes.set(this, scope);
    scope.unsubscribe = session.subscribe(() => { if (!owns(this, scope)) this.clear(); });
  },
  onShow() {
    syncAuthRoute();
    const scope = scopes.get(this);
    if (!scope || !owns(this, scope) || this.data.ready) return;
    this.setData({ ready: true });
    void this.checkAvailability();
  },
  onUnload() { this.clear(); },
  clear() {
    scopes.get(this)?.unsubscribe?.();
    scopes.delete(this);
    this.setData(initialData());
  },
  async checkAvailability() {
    const scope = scopes.get(this);
    if (!scope || !owns(this, scope) || this.data.pending || this.data.availability === 'ready' || this.data.availability === 'checking') return;
    this.setData({ availability: 'checking', error: '' });
    try {
      const { available } = await coach.capabilities();
      if (owns(this, scope)) this.setData({ availability: available ? 'ready' : 'offline' });
    } catch {
      if (owns(this, scope)) this.setData({ availability: 'error' });
    }
  },
  changeScene(event: WechatMiniprogram.CustomEvent<{ value: string | number }>) {
    const scope = scopes.get(this);
    if (!scope || !owns(this, scope) || this.data.availability !== 'ready' || this.data.pending) return;
    const { value } = event.detail;
    const sceneIndex = typeof value === 'string' && /^[0-9]$/.test(value) ? Number(value) : value;
    if (typeof sceneIndex === 'number' && Number.isInteger(sceneIndex) && sceneIndex >= 0 && sceneIndex < coachScenes.length) {
      this.setData({ sceneIndex, error: '' });
    }
  },
  inputDraft(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const scope = scopes.get(this);
    if (!scope || !owns(this, scope) || this.data.availability !== 'ready' || this.data.pending) return;
    const { value } = event.detail;
    if (typeof value === 'string' && value.length <= maxCoachMessageLength) {
      this.setData({ draft: value, hasMessage: validCoachMessage(value), error: '' });
    }
  },
  async send() {
    const scope = scopes.get(this);
    const { draft, sceneIndex, pending, availability } = this.data;
    const scene = coachScenes[sceneIndex];
    if (!scope || !owns(this, scope) || pending || availability !== 'ready' || !scene || !validCoachMessage(draft)) return;
    this.setData({ pending: true, error: '' });
    try {
      const conversationId = scope.conversationId ?? await createConversationId();
      if (!owns(this, scope)) return;
      scope.conversationId = conversationId;
      const message = draft.trim();
      const { answer } = await coach.send({ conversationId, scene: scene.value, message });
      if (!owns(this, scope)) return;
      const turns = [...this.data.turns, { id: ++scope.nextTurn, sceneLabel: scene.label, message, answer }].slice(-maxVisibleTurns);
      this.setData({ turns, draft: '', hasMessage: false });
    } catch (error) {
      if (owns(this, scope)) this.setData({ error: coachSendError(error) });
    } finally {
      if (owns(this, scope)) this.setData({ pending: false });
    }
  },
});
