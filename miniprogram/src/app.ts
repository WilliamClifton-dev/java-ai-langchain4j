import { syncAuthRoute } from './auth/navigation';
import { session } from './auth/runtime';

App({
  onLaunch() {
    // Cold launch deliberately does not request a login code or restore saved credentials.
    session.subscribe(syncAuthRoute);
  },
  onShow() {
    syncAuthRoute();
  },
});
