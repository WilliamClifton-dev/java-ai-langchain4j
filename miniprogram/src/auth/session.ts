import { ApiError, COACH_PATHS, CurrentSession, invalidResponse, isUnauthorized, SignInChoice, Tokens } from '../api/contract';
import { Api, ApiResponse, BusinessRequest } from '../api/http';

export type SessionState =
  | { phase: 'signed-out'; reason?: 'expired' | 'logout' }
  | { phase: 'signing-in' }
  | { phase: 'signed-in'; userId: string; profileInitializationRequired: boolean };

export type LogoutResult = 'revoked' | 'local-only' | 'no-session';

interface RefreshFlight {
  previous: Tokens;
  rotated: Promise<Tokens>;
}

const changed = () => new ApiError('SESSION_CHANGED', 'Session changed during request');
const expired = () => new ApiError('SESSION_EXPIRED', 'Sign in again');

export class SessionManager {
  // These fields must never be copied to page data, storage, or App.globalData.
  private tokens?: Tokens;
  private flight?: RefreshFlight;
  private epoch = 0;
  private profileRequired = false;
  private profileRevision = 0;
  private reason?: 'expired' | 'logout';
  private signingIn = false;
  private listeners = new Set<() => void>();

  constructor(private readonly api: Api, private readonly getCode: () => Promise<string>, private readonly now = Date.now) {}

  snapshot(): SessionState {
    if (this.tokens) return { phase: 'signed-in', userId: this.tokens.userId, profileInitializationRequired: this.profileRequired };
    if (this.signingIn) return { phase: 'signing-in' };
    return this.reason ? { phase: 'signed-out', reason: this.reason } : { phase: 'signed-out' };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async signIn(choice: SignInChoice): Promise<void> {
    if (this.signingIn || this.tokens) throw new ApiError('AUTH_BUSY', 'Sign-in is already active');
    const selected = validateChoice(choice);
    const epoch = ++this.epoch;
    this.reason = undefined;
    this.signingIn = true;
    this.notify();
    try {
      const code = await this.getCode();
      if (epoch !== this.epoch) throw changed();
      if (typeof code !== 'string' || !code.trim() || code.length > 256) throw new ApiError('WX_LOGIN_FAILED', 'No WeChat login code');
      const tokens = await this.api.signIn(selected, code);
      if (epoch !== this.epoch) throw changed();
      this.install(tokens);
    } catch (error) {
      if (epoch !== this.epoch) throw changed();
      throw error;
    } finally {
      if (epoch === this.epoch) {
        this.signingIn = false;
        this.notify();
      }
    }
  }

  async request<T = unknown>(options: BusinessRequest): Promise<ApiResponse<T>> {
    const epoch = this.epoch;
    const profileRevision = this.profileRevision;
    const coachNeedsProfile = options.path === COACH_PATHS.messages || options.path === COACH_PATHS.capabilities;
    try {
      const send = this.api.prepareBusiness<T>(options);
      const { result } = await this.authorized(access => {
        // Refresh can discover an incomplete profile before replaying a coach request.
        if (coachNeedsProfile && this.profileRequired) throw new ApiError('PROFILE_REQUIRED', 'Complete your profile first', 409);
        return send(access);
      });
      this.assertActive(epoch);
      return result;
    } catch (error) {
      // A server-side profile gate can be newer than the flag returned at sign-in.
      if (epoch === this.epoch && profileRevision === this.profileRevision && this.tokens && !this.profileRequired
          && (coachNeedsProfile || options.path.startsWith('/api/v1/tracking/'))
          && error instanceof ApiError && error.status === 409 && error.code === 'PROFILE_REQUIRED') {
        this.setProfileRequired(true);
        this.notify();
      }
      throw error;
    }
  }

  async me(): Promise<CurrentSession> {
    const { result, used, epoch } = await this.authorized(access => this.api.me(access));
    if (epoch !== this.epoch) throw changed();
    if (!sameSession(used, result)) throw invalidResponse();
    // An /me from the pre-rotation access token must not override newer routing state.
    if (this.tokens === used && this.profileRequired !== result.profileInitializationRequired) {
      this.setProfileRequired(result.profileInitializationRequired);
      this.notify();
    }
    return result;
  }

  async logout(): Promise<LogoutResult> {
    const previous = this.tokens;
    const inFlight = this.flight && this.flight.previous === previous ? this.flight.rotated : undefined;
    this.clear('logout');
    if (!previous) return 'no-session';

    // Detached revocation uses only the session captured before clear(), never the new current session.
    try {
      if (inFlight) {
        const latest = await inFlight.catch(() => previous);
        await this.api.logout(latest.accessToken);
      } else {
        try {
          await this.api.logout(previous.accessToken);
        } catch (error) {
          if (!isUnauthorized(error)) throw error;
          const latest = await this.rotate(previous);
          await this.api.logout(latest.accessToken);
        }
      }
      return 'revoked';
    } catch {
      return 'local-only';
    }
  }

  private async authorized<T>(send: (access: string) => Promise<T>): Promise<{ result: T; used: Tokens; epoch: number }> {
    const epoch = this.epoch;
    const initial = this.tokens;
    if (!initial) throw new ApiError('AUTH_REQUIRED', 'Sign in first');
    let used = initial;
    for (let attempt = 0; ; attempt++) {
      this.assertActive(epoch);
      try {
        const result = await send(used.accessToken);
        this.assertActive(epoch);
        return { result, used, epoch };
      } catch (error) {
        this.assertActive(epoch);
        if (!isUnauthorized(error)) throw error;
        if (attempt === 1) {
          if (this.tokens === used) this.clear('expired');
          throw expired();
        }
        await this.refreshAfter401(epoch, used);
        this.assertActive(epoch);
        // A late 401 can reuse a token already rotated by a different request.
        used = this.tokens!;
      }
    }
  }

  private async refreshAfter401(epoch: number, previous: Tokens): Promise<void> {
    if (this.tokens !== previous) return;
    const flight = this.flight?.previous === previous ? this.flight : { previous, rotated: this.rotate(previous) };
    this.flight = flight;
    try {
      const tokens = await flight.rotated;
      this.assertActive(epoch);
      if (this.tokens === previous) {
        this.install(tokens);
        this.notify();
      }
    } catch {
      this.assertActive(epoch);
      this.clear('expired');
      throw expired();
    } finally {
      if (this.flight === flight) this.flight = undefined;
    }
  }

  private async rotate(previous: Tokens): Promise<Tokens> {
    if (Date.parse(previous.refreshExpiresAt) <= this.now()) throw expired();
    const tokens = await this.api.refresh(previous.refreshToken);
    if (!sameSession(previous, tokens)) throw invalidResponse();
    return tokens;
  }

  private install(tokens: Tokens) {
    this.tokens = tokens;
    this.setProfileRequired(tokens.profileInitializationRequired);
  }

  private setProfileRequired(required: boolean) {
    if (this.profileRequired === required) return;
    this.profileRequired = required;
    this.profileRevision++;
  }

  private assertActive(epoch: number) {
    if (epoch === this.epoch && this.tokens) return;
    if (epoch + 1 === this.epoch && this.reason === 'expired') throw expired();
    throw changed();
  }

  private clear(reason: 'expired' | 'logout') {
    this.epoch++;
    this.tokens = undefined;
    this.flight = undefined;
    this.setProfileRequired(false);
    this.reason = reason;
    this.signingIn = false;
    this.notify();
  }

  private notify() {
    this.listeners.forEach(listener => listener());
  }
}

function sameSession(a: Tokens, b: Pick<Tokens, 'userId' | 'sessionId'>): boolean {
  return a.userId === b.userId && a.sessionId === b.sessionId;
}

export function validateChoice(choice: SignInChoice): SignInChoice {
  if (choice.kind === 'login') return { kind: 'login' };
  if (choice.kind === 'bind') {
    const email = choice.email.trim();
    if (/^[^\s@]+@[^\s@]+$/.test(email) && email.length <= 254 && choice.password.length >= 12 && choice.password.length <= 128) {
      return { kind: 'bind', email, password: choice.password };
    }
    throw new ApiError('INVALID_BIND_FORM', 'Enter your Web email and password');
  }
  throw new ApiError('AUTH_CHOICE_REQUIRED', 'Choose login or binding first');
}
