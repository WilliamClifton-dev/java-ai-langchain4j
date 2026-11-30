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
} as const;

const protectedPages = new Set<string>([routes.meal, routes.training, routes.daily, routes.review, routes.plan]);
let navigating = false;

export function signedInRoute(state: SessionState) {
  return state.phase === 'signed-in' ? (state.profileInitializationRequired ? routes.profile : routes.home) : undefined;
}

export function syncAuthRoute() {
  if (navigating) return;
  const pages = getCurrentPages();
  const current = pages[pages.length - 1]?.route;
  if (!current) return;
  const fromHome = pages[pages.length - 2]?.route === routes.home;
  const target = desiredRoute(current, fromHome);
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

function desiredRoute(current: string, fromHome = false): string {
  const target = signedInRoute(session.snapshot());
  if (target === routes.home && (protectedPages.has(current) || (current === routes.profile && fromHome))) return current;
  return target ?? (current === routes.bind ? routes.bind : routes.login);
}

export async function exitSession() {
  if (await session.logout() === 'local-only') {
    if (session.snapshot().phase === 'signed-out') {
      wx.showToast({ title: '已在本机退出，服务端会话未确认撤销', icon: 'none', duration: 3500 });
    }
  }
}

