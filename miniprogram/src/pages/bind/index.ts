import { signInError } from '../../auth/messages';
import { openLegal, routes, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';
import { validateChoice } from '../../auth/session';

Page({
  openLegal() { if (!this.data.pending) openLegal(); },
  data: { pending: false, showForm: true, error: '' },
  onShow() {
    if (!this.data.pending) this.setData({ showForm: true });
    syncAuthRoute();
  },
  onHide() {
    this.setData({ showForm: false });
  },
  async submit(event: WechatMiniprogram.FormSubmit) {
    if (this.data.pending || session.snapshot().phase !== 'signed-out') return;
    const { email, password } = event.detail.value;
    try {
      const choice = validateChoice({ kind: 'bind', email: typeof email === 'string' ? email : '', password: typeof password === 'string' ? password : '' });
      // Unmount inputs before the request; the password is never mirrored into page data.
      this.setData({ pending: true, showForm: false, error: '' });
      await session.signIn(choice);
      syncAuthRoute();
    } catch (error) {
      if (getCurrentPages().some(page => page === this)) this.setData({ error: signInError(error) });
    } finally {
      const pages = getCurrentPages();
      if (pages.some(page => page === this) && this.data.pending) {
        this.setData({ pending: false, showForm: pages[pages.length - 1] === this });
      }
    }
  },
  backToLogin() {
    if (this.data.pending || session.snapshot().phase !== 'signed-out') return;
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: `/${routes.login}` });
  },
});
