import { session } from './runtime';
import { SessionState } from './session';

export const routes = {
  login: 'pages/login/index',
  bind: 'pages/bind/index',
  profile: 'pages/profile/index',
  home: 'pages/home/index',
  meal: 'pages/meal/index',
  training: 'pages/training/index',
  daily: 'pages/daily/index',
  review: 'pages/review/index',
  plan: 'pages/plan/index',
  hbti: 'pages/hbti/index',
  coach: 'pages/coach/index',
  legal: 'pages/legal/index',
} as const;

const protectedPages = new Set<string>([routes.meal, routes.training, routes.daily, routes.review, routes.plan, routes.hbti, routes.coach]);
let navigating = false;

export function signedInRoute(state: SessionState) {
  return state.phase === 'signed-in' ? (state.profileInitializationRequired ? routes.profile : routes.home) : undefined;
}

export function syncAuthRoute() {
  if (navigating) return;
  const pages = getCurrentPages();
  const current = pages[pages.length - 1]?.route;
  if (!current) return;
  const parent = pages[pages.length - 2]?.route;
  const fromHome = parent === routes.home;
  const target = desiredRoute(current, parent, pages[pages.length - 3]?.route);
  // If initialization becomes required again, discard the old home stack even on the profile page.
  if (target === current && !(current === routes.profile && fromHome && signedInRoute(session.snapshot()) === routes.profile)) return;
  navigating = true;
  // Replace the page stack so Back cannot return to an old/private screen.
  wx.reLaunch({
    url: `/${target}`,
    success: () => {
      navigating = false;
      if (desiredRoute(target) !== target) syncAuthRoute();
    },
    fail: () => {
      navigating = false;
      wx.showToast({ title: '无法打开页面，请重试', icon: 'none' });
    },
  });
}

function desiredRoute(current: string, parent?: string, grandparent?: string): string {
  const target = signedInRoute(session.snapshot());
  if (current === routes.legal) {
    // Public document, but do not leave an invalid auth/profile page underneath it in the stack.
    if (!parent || (!target && (parent === routes.login || parent === routes.bind))
        || (parent === routes.profile && (target === routes.home ? grandparent === routes.home
          : target === routes.profile && grandparent !== routes.home))) return current;
  }
  if (target === routes.home && (protectedPages.has(current) || (current === routes.profile && parent === routes.home))) return current;
  return target ?? (current === routes.bind ? routes.bind : routes.login);
}

export function openLegal() {
  wx.navigateTo({ url: `/${routes.legal}`,
    fail: () => wx.showToast({ title: '无法打开隐私说明与用户协议，请重试', icon: 'none' }) });
}

export async function exitSession() {
  if (await session.logout() === 'local-only') {
    if (session.snapshot().phase === 'signed-out') {
      wx.showToast({ title: '已在本机退出，服务端会话未确认撤销', icon: 'none', duration: 3500 });
    }
  }
}

