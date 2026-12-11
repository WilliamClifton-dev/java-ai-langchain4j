import { routes, signedInRoute, syncAuthRoute } from '../../auth/navigation';
import { session } from '../../auth/runtime';

Page({
  data: { standalone: false },
  onLoad() { this.setData({ standalone: getCurrentPages().length <= 1 }); },
  onShow() { syncAuthRoute(); },
  returnToApp() {
    wx.reLaunch({ url: `/${signedInRoute(session.snapshot()) ?? routes.login}`,
      fail: () => wx.showToast({ title: '无法返回，请重试', icon: 'none' }) });
  },
});
