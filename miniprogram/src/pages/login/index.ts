import { signInError } from '../../auth/messages';
import { openLegal, routes, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';

Page({
  openLegal() { if (!this.data.pending) openLegal(); },
  data: { pending: false, error: '', notice: '' },
  onShow() {
    const current = session.snapshot();
    this.setData({ notice: current.phase === 'signed-out' && current.reason === 'expired' ? '会话已失效，请重新登录。' : '' });
    syncAuthRoute();
  },
  async login() {
    if (this.data.pending || session.snapshot().phase !== 'signed-out') return;
    this.setData({ pending: true, error: '', notice: '' });
    try {
      await session.signIn({ kind: 'login' });
      syncAuthRoute();
    } catch (error) {
      if (getCurrentPages().some(page => page === this)) this.setData({ error: signInError(error) });
    } finally {
      if (getCurrentPages().some(page => page === this)) this.setData({ pending: false });
    }
  },
  chooseBind() {
    if (this.data.pending || session.snapshot().phase !== 'signed-out') return;
    // Navigation only. The bind form obtains a fresh code after a valid submission.
    wx.navigateTo({ url: `/${routes.bind}`, fail: () => this.setData({ error: '无法打开绑定页面，请重试。' }) });
  },
});
