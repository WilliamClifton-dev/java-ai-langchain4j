import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { resetCsrfTokenForTests } from './api/http';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const session = {
  user: { id: 'account-123', email: 'user@example.com' },
  accessExpiresAt: '2026-08-16T14:00:00Z',
};

describe('account experience', () => {
  afterEach(() => {
    resetCsrfTokenForTests();
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it('recovers an expired access session through the refresh cookie', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required', details: {} } }, 401))
      .mockResolvedValueOnce(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }))
      .mockResolvedValueOnce(jsonResponse(session))
      .mockResolvedValueOnce(jsonResponse(session));
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    expect(await screen.findByRole('heading', { name: '身份信息' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /完善个人档案/ })).toHaveAttribute('href', '/profile');
    expect(screen.getByRole('link', { name: /完成 HBTI 测评/ })).toHaveAttribute('href', '/assessment');
    expect(screen.getByRole('link', { name: /记录今天/ })).toHaveAttribute('href', '/tracking');
    expect(screen.getAllByText('user@example.com')).toHaveLength(2);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      '/api/v1/auth/session',
      '/api/v1/auth/csrf',
      '/api/v1/auth/refresh',
      '/api/v1/auth/session',
    ]);
  });

  it('lets an anonymous user log in without storing a browser token', async () => {
    window.history.replaceState({}, '', '/?view=account#identity');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required', details: {} } }, 401))
      .mockResolvedValueOnce(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }))
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'INVALID_REFRESH_TOKEN', message: 'Refresh token invalid', details: {} } }, 401))
      .mockResolvedValueOnce(jsonResponse(session));
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<App />);

    await user.type(await screen.findByLabelText('邮箱'), 'user@example.com');
    await user.type(screen.getByLabelText('密码'), 'correct horse battery staple');
    await user.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByRole('heading', { name: '身份信息' })).toBeInTheDocument();
    const loginRequest = fetchMock.mock.calls[3];
    expect(loginRequest[0]).toBe('/api/v1/auth/login');
    expect(JSON.parse(loginRequest[1]?.body as string)).toEqual({
      email: 'user@example.com',
      password: 'correct horse battery staple',
    });
    expect(window.localStorage).toHaveLength(0);
    expect(`${window.location.search}${window.location.hash}`).toBe('?view=account#identity');
  });

  it('clears the local session after an idempotent logout', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(session))
      .mockResolvedValueOnce(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: '退出登录' }));

    await waitFor(() => expect(screen.getByRole('heading', { name: '登录你的工作区' })).toBeInTheDocument());
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/auth/logout');
  });

  it('keeps the session visible when server-side logout is not confirmed', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(session))
      .mockResolvedValueOnce(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }))
      .mockRejectedValueOnce(new TypeError('network unavailable'));
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: '退出登录' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('当前会话仍然有效');
    expect(screen.getByRole('heading', { name: '身份信息' })).toBeInTheDocument();
  });

  it('restores the persisted profile and safety gate', async () => {
    window.history.replaceState({}, '', '/profile');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(session))
      .mockResolvedValueOnce(jsonResponse({
        userId: 'account-123', dateOfBirth: '1990-01-01', calculationSex: 'FEMALE',
        heightCm: 165, currentWeightKg: 70, targetWeightKg: 60,
        activityLevel: 'MODERATE', timeZone: 'Asia/Hong_Kong',
      }))
      .mockResolvedValueOnce(jsonResponse({
        id: 'screen-1', version: 1, status: 'ELIGIBLE', automaticPlanningAllowed: true,
        reasonCodes: [], guidance: 'Automatic planning is available.', createdAt: '2026-08-16T12:00:00Z',
      }));
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    expect(await screen.findByRole('heading', { name: '个人档案与安全筛查' })).toBeInTheDocument();
    expect(await screen.findByText('可以进入自动计划')).toBeInTheDocument();
    expect(screen.getByDisplayValue('70')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      '/api/v1/auth/session', '/api/v1/profile', '/api/v1/profile/screenings/current',
    ]);
  });

  it('requires an explicit no-risk confirmation before submitting an empty safety screen', async () => {
    window.history.replaceState({}, '', '/profile');
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/profile') return Promise.resolve(jsonResponse({
        userId: 'account-123', dateOfBirth: '1990-01-01', calculationSex: 'FEMALE',
        heightCm: 165, currentWeightKg: 70, targetWeightKg: 60, activityLevel: 'MODERATE', timeZone: 'Asia/Hong_Kong',
      }));
      if (path === '/api/v1/profile/screenings/current') return Promise.resolve(jsonResponse({ error: { code: 'PROFILE_NOT_FOUND', message: 'Profile was not found', details: {} } }, 404));
      if (path === '/api/v1/auth/csrf') return Promise.resolve(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }));
      if (path === '/api/v1/profile/screenings') return Promise.resolve(jsonResponse({
        id: 'screen-1', version: 1, status: 'ELIGIBLE', automaticPlanningAllowed: true,
        reasonCodes: [], guidance: 'Eligible.', createdAt: '2026-08-16T12:00:00Z',
      }, 201));
      return Promise.reject(new Error(`unexpected request ${init?.method ?? 'GET'} ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole('heading', { name: '个人档案与安全筛查' })).toBeInTheDocument();
    expect(await screen.findByText('请明确确认“以上情况均不符合我”，或选择至少一项需要关注的情况')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: '提交筛查' });
    expect(submit).toBeDisabled();
    expect(fetchMock.mock.calls.some((call) => call[0] === '/api/v1/profile/screenings')).toBe(false);

    await user.click(screen.getByRole('checkbox', { name: '以上情况均不符合我' }));
    expect(submit).toBeEnabled();
    await user.click(submit);
    await screen.findByText('可以进入自动计划');
    const request = fetchMock.mock.calls.find((call) => call[0] === '/api/v1/profile/screenings');
    expect(JSON.parse(request?.[1]?.body as string)).toEqual({
      pregnantOrBreastfeeding: false, eatingDisorderHistory: false,
      medicalGuidanceRequired: false, weightAffectingMedication: false, concerningSymptoms: false,
    });
  });

  it('walks through the HBTI questionnaire and submits all answers once', async () => {
    window.history.replaceState({}, '', '/assessment');
    const items = Array.from({ length: 16 }, (_, index) => ({
      itemKey: `q${index + 1}`, ordinal: index + 1,
      titleZh: index === 3 ? '我对甜食、精制主食或奶茶这类高奖励碳水的反应特别强。' : `问题 ${index + 1}`,
      hintZh: '请选择最符合你近况的选项', titleEn: `Question ${index + 1}`, hintEn: 'Choose one',
    }));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(session))
      .mockResolvedValueOnce(jsonResponse({
        version: '1.0.0', displayName: 'HBTI', answerMin: 1, answerMax: 5,
        dimensions: [], items, limitation: 'HBTI is an exploratory behavioral tendency assessment, not a diagnosis.',
      }))
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'ASSESSMENT_RESULT_NOT_FOUND', message: 'No result', details: {} } }, 404))
      .mockResolvedValueOnce(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }))
      .mockResolvedValueOnce(jsonResponse({
        result: { id: 'r1', definitionVersion: '1.0.0', scoringRuleVersion: '1.0.0', dimensions: [], typeCode: 'FHRN', limitation: 'HBTI is an exploratory behavioral tendency assessment, not a diagnosis.', completedAt: '2026-08-16T12:00:00Z' }, replayed: false,
      }));
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'HBTI 行为倾向测评' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '开始测评' }));
    for (let index = 0; index < 16; index += 1) {
      if (index === 3) {
        expect(screen.getByText(/容易产生明显的想吃、继续吃或优先选择它们的冲动/)).toBeInTheDocument();
      }
      await user.click(screen.getByRole('radio', { name: '3' }));
      if (index === 15) {
        await user.click(screen.getByRole('button', { name: '提交测评' }));
      } else {
        expect(await screen.findByRole('heading', { name: index === 2
          ? '我对甜食、精制主食或奶茶这类高奖励碳水的反应特别强。'
          : `问题 ${index + 2}` })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: '下一题' })).not.toBeInTheDocument();
      }
    }
    expect(await screen.findByRole('heading', { name: 'HBTI 维度画像' })).toBeInTheDocument();
    expect(screen.getByText('FHRN')).toBeInTheDocument();
    expect(fetchMock.mock.calls[4][0]).toBe('/api/v1/assessments/hbti/submissions');
    expect(new Headers(fetchMock.mock.calls[4][1]?.headers).get('Idempotency-Key')).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[4][1]?.body as string).answers).toHaveLength(16);
  });

  it('restores an unfinished HBTI questionnaire after a refresh', async () => {
    window.history.replaceState({}, '', '/assessment');
    const items = [1, 2].map((index) => ({
      itemKey: `q${index}`, ordinal: index, titleZh: `问题 ${index}`, hintZh: '请选择最符合你近况的选项',
      titleEn: `Question ${index}`, hintEn: 'Choose one',
    }));
    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/assessments/hbti/definitions/1.0.0') return Promise.resolve(jsonResponse({
        version: '1.0.0', displayName: 'HBTI', answerMin: 1, answerMax: 5,
        dimensions: [], items, limitation: 'HBTI is exploratory.',
      }));
      if (path === '/api/v1/assessments/hbti/results/current') return Promise.resolve(jsonResponse({ error: { code: 'ASSESSMENT_RESULT_NOT_FOUND', message: 'No result', details: {} } }, 404));
      return Promise.reject(new Error(`unexpected request ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    const firstRender = render(<App />);
    await user.click(await screen.findByRole('button', { name: '开始测评' }));
    await user.click(screen.getByRole('radio', { name: '4' }));
    expect(await screen.findByRole('heading', { name: '问题 2' })).toBeInTheDocument();
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
    firstRender.unmount();

    render(<App />);
    expect(await screen.findByRole('heading', { name: '问题 2' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('已恢复上次未完成的进度');
    await user.click(screen.getByRole('button', { name: '上一题' }));
    expect(await screen.findByRole('heading', { name: '问题 1' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '4' })).toBeChecked();
  });

  it('reuses the assessment submission key after a failed request and refresh', async () => {
    window.history.replaceState({}, '', '/assessment');
    const items = [1, 2].map((index) => ({
      itemKey: `q${index}`, ordinal: index, titleZh: `问题 ${index}`, hintZh: '请选择最符合你近况的选项',
      titleEn: `Question ${index}`, hintEn: 'Choose one',
    }));
    let submissionAttempts = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/assessments/hbti/definitions/1.0.0') return Promise.resolve(jsonResponse({
        version: '1.0.0', displayName: 'HBTI', answerMin: 1, answerMax: 5,
        dimensions: [], items, limitation: 'HBTI is exploratory.',
      }));
      if (path === '/api/v1/assessments/hbti/results/current') return Promise.resolve(jsonResponse({ error: { code: 'ASSESSMENT_RESULT_NOT_FOUND', message: 'No result', details: {} } }, 404));
      if (path === '/api/v1/auth/csrf') return Promise.resolve(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }));
      if (path === '/api/v1/assessments/hbti/submissions') {
        submissionAttempts += 1;
        if (submissionAttempts === 1) return Promise.reject(new TypeError('network unavailable'));
        return Promise.resolve(jsonResponse({
          result: { id: 'r1', definitionVersion: '1.0.0', scoringRuleVersion: '1.0.0', dimensions: [], typeCode: 'FHRN', limitation: 'HBTI is exploratory.', completedAt: '2026-08-16T12:00:00Z' },
          replayed: true,
        }));
      }
      return Promise.reject(new Error(`unexpected request ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    const firstRender = render(<App />);
    await user.click(await screen.findByRole('button', { name: '开始测评' }));
    await user.click(screen.getByRole('radio', { name: '3' }));
    await user.click(screen.getByRole('radio', { name: '3' }));
    await user.click(screen.getByRole('button', { name: '提交测评' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('提交失败');
    const firstKey = new Headers(fetchMock.mock.calls.find((call) => call[0] === '/api/v1/assessments/hbti/submissions')?.[1]?.headers)
      .get('Idempotency-Key');
    expect(firstKey).toBeTruthy();
    firstRender.unmount();

    render(<App />);
    expect(await screen.findByRole('status')).toHaveTextContent('已恢复上次未完成的进度');
    await user.click(screen.getByRole('button', { name: '提交测评' }));
    expect(await screen.findByRole('heading', { name: 'HBTI 维度画像' })).toBeInTheDocument();
    const submissionRequests = fetchMock.mock.calls.filter((call) => call[0] === '/api/v1/assessments/hbti/submissions');
    const retryKey = new Headers(submissionRequests[1][1]?.headers).get('Idempotency-Key');
    expect(retryKey).toBe(firstKey);
  });

  it('creates, validates, confirms and activates a server-calculated plan', async () => {
    window.history.replaceState({}, '', '/plan');
    const plan = (status: string) => ({
      id: 'version-1', planId: 'plan-1', versionNo: 1, status, goal: 'LOSS',
      formulaVersion: 'MIFFLIN_ST_JEOR_METRIC_V1', targetPolicyVersion: 'BOUNDED_TARGET_POLICY_V1',
      bmi: 25.7, bmrKcalPerDay: 1450, tdeeKcalPerDay: 2100,
      energyMinKcalPerDay: 1750, energyMaxKcalPerDay: 1900,
      weeklyWeightChangeMinPercent: -0.75, weeklyWeightChangeMaxPercent: -0.25,
      createdAt: '2026-08-16T12:00:00Z', validatedAt: status === 'DRAFT' ? null : '2026-08-16T12:01:00Z',
      confirmedAt: ['CONFIRMED', 'ACTIVE'].includes(status) ? '2026-08-16T12:02:00Z' : null,
      activatedAt: status === 'ACTIVE' ? '2026-08-16T12:03:00Z' : null, replacedAt: null,
      guidance: 'Targets are planning estimates, not medical prescriptions or guaranteed outcomes.',
    });
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/profile') return Promise.resolve(jsonResponse({ userId: 'account-123', dateOfBirth: '1990-01-01', calculationSex: 'FEMALE', heightCm: 165, currentWeightKg: 70, targetWeightKg: 60, activityLevel: 'MODERATE', timeZone: 'Asia/Hong_Kong' }));
      if (path === '/api/v1/profile/screenings/current') return Promise.resolve(jsonResponse({ id: 'screen-1', version: 1, status: 'ELIGIBLE', automaticPlanningAllowed: true, reasonCodes: [], guidance: 'Automatic planning is available.', createdAt: '2026-08-16T12:00:00Z' }));
      if (path === '/api/v1/assessments/hbti/results/current') return Promise.resolve(jsonResponse({ id: 'result-1', definitionVersion: '1.0.0', scoringRuleVersion: '1.0.0', dimensions: [], typeCode: 'FHRN', limitation: 'HBTI is exploratory.', completedAt: '2026-08-16T12:00:00Z' }));
      if (path === '/api/v1/plans/active') return Promise.resolve(jsonResponse({ error: { code: 'PLAN_VERSION_NOT_FOUND', message: 'No active plan', details: {} } }, 404));
      if (path === '/api/v1/auth/csrf') return Promise.resolve(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }));
      if (path === '/api/v1/plans/drafts') return Promise.resolve(jsonResponse(plan('DRAFT'), 201));
      if (path.endsWith('/validation')) return Promise.resolve(jsonResponse(plan('VALIDATED')));
      if (path.endsWith('/confirmation')) return Promise.resolve(jsonResponse(plan('CONFIRMED')));
      if (path.endsWith('/activation')) return Promise.resolve(jsonResponse(plan('ACTIVE')));
      return Promise.reject(new Error(`unexpected request ${path}`));
    }));

    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole('heading', { name: '体重管理计划' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '减脂 / 减重' }));
    await user.click(screen.getByRole('button', { name: '生成计划草稿' }));
    expect(await screen.findByText('草稿')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '确认并启用计划' }));
    expect(await screen.findByText('当前计划已启用')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '记录今天' })).toHaveAttribute('href', '/tracking');
    expect(screen.getByRole('link', { name: '查看七日回顾' })).toHaveAttribute('href', '/review');
    expect(calls).toContain('POST /api/v1/plans/drafts');
    expect(calls).toContain('POST /api/v1/plans/plan-1/versions/version-1/validation');
    expect(calls).toContain('POST /api/v1/plans/plan-1/versions/version-1/confirmation');
    expect(calls).toContain('POST /api/v1/plans/plan-1/versions/version-1/activation');
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    const draftRequest = fetchCalls.find((call) => call[0] === '/api/v1/plans/drafts');
    const activationRequest = fetchCalls.find((call) => String(call[0]).endsWith('/activation'));
    expect(new Headers(draftRequest?.[1]?.headers).get('Idempotency-Key')).toBeTruthy();
    expect(new Headers(activationRequest?.[1]?.headers).get('Idempotency-Key')).toBeTruthy();
    expect(JSON.parse(draftRequest?.[1]?.body as string)).toEqual({ goal: 'LOSS' });
  });

  it('blocks planning when the persisted safety gate requires professional review', async () => {
    window.history.replaceState({}, '', '/plan');
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/profile') return Promise.resolve(jsonResponse({ userId: 'account-123', dateOfBirth: '1990-01-01', calculationSex: 'FEMALE', heightCm: 165, currentWeightKg: 70, targetWeightKg: 60, activityLevel: 'MODERATE', timeZone: 'Asia/Hong_Kong' }));
      if (path === '/api/v1/profile/screenings/current') return Promise.resolve(jsonResponse({ id: 'screen-1', version: 1, status: 'PROFESSIONAL_REVIEW', automaticPlanningAllowed: false, reasonCodes: ['MEDICAL_GUIDANCE_REQUIRED'], guidance: 'Please consult a qualified professional before planning.', createdAt: '2026-08-16T12:00:00Z' }));
      if (path === '/api/v1/assessments/hbti/results/current') return Promise.resolve(jsonResponse({ id: 'result-1', definitionVersion: '1.0.0', scoringRuleVersion: '1.0.0', dimensions: [], typeCode: 'FHRN', limitation: 'HBTI is exploratory.', completedAt: '2026-08-16T12:00:00Z' }));
      if (path === '/api/v1/plans/active') return Promise.resolve(jsonResponse({ error: { code: 'PLAN_VERSION_NOT_FOUND', message: 'No active plan', details: {} } }, 404));
      return Promise.reject(new Error(`unexpected request ${path}`));
    }));

    render(<App />);
    expect(await screen.findByText('自动计划已暂停')).toBeInTheDocument();
    expect(screen.getByText('请先完成安全筛查并确认可以进入自动计划。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '生成计划草稿' })).not.toBeInTheDocument();
  });

  it('keeps an existing active plan visible when new planning becomes blocked', async () => {
    window.history.replaceState({}, '', '/plan');
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/profile') return Promise.resolve(jsonResponse({ userId: 'account-123', dateOfBirth: '1990-01-01', calculationSex: 'FEMALE', heightCm: 165, currentWeightKg: 70, targetWeightKg: 60, activityLevel: 'MODERATE', timeZone: 'Asia/Hong_Kong' }));
      if (path === '/api/v1/profile/screenings/current') return Promise.resolve(jsonResponse({ id: 'screen-2', version: 2, status: 'PROFESSIONAL_REVIEW', automaticPlanningAllowed: false, reasonCodes: ['MEDICAL_GUIDANCE_REQUIRED'], guidance: 'Professional review required.', createdAt: '2026-08-16T13:00:00Z' }));
      if (path === '/api/v1/assessments/hbti/results/current') return Promise.resolve(jsonResponse({ id: 'result-1', definitionVersion: '1.0.0', scoringRuleVersion: '1.0.0', dimensions: [], typeCode: 'FHRN', limitation: 'HBTI is exploratory.', completedAt: '2026-08-16T12:00:00Z' }));
      if (path === '/api/v1/plans/active') return Promise.resolve(jsonResponse({ id: 'version-1', planId: 'plan-1', versionNo: 1, status: 'ACTIVE', goal: 'LOSS', formulaVersion: 'MIFFLIN_ST_JEOR_METRIC_V1', targetPolicyVersion: 'BOUNDED_TARGET_POLICY_V1', bmi: 25.7, bmrKcalPerDay: 1450, tdeeKcalPerDay: 2100, energyMinKcalPerDay: 1750, energyMaxKcalPerDay: 1900, weeklyWeightChangeMinPercent: -0.75, weeklyWeightChangeMaxPercent: -0.25, createdAt: '2026-08-16T12:00:00Z', validatedAt: '2026-08-16T12:01:00Z', confirmedAt: '2026-08-16T12:02:00Z', activatedAt: '2026-08-16T12:03:00Z', replacedAt: null, guidance: 'Planning estimate only.' }));
      return Promise.reject(new Error(`unexpected request ${path}`));
    }));

    render(<App />);
    expect(await screen.findByText('当前计划已启用')).toBeInTheDocument();
    expect(screen.getByText('已启用')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '生成计划草稿' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '制定新计划' })).not.toBeInTheDocument();
  });

  it('lets an eligible user start a replacement from an active plan', async () => {
    window.history.replaceState({}, '', '/plan');
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/profile') return Promise.resolve(jsonResponse({ userId: 'account-123' }));
      if (path === '/api/v1/profile/screenings/current') return Promise.resolve(jsonResponse({ status: 'ELIGIBLE', automaticPlanningAllowed: true, guidance: 'Eligible.' }));
      if (path === '/api/v1/assessments/hbti/results/current') return Promise.resolve(jsonResponse({ typeCode: 'FHRN' }));
      if (path === '/api/v1/plans/active') return Promise.resolve(jsonResponse({ id: 'version-1', planId: 'plan-1', versionNo: 1, status: 'ACTIVE', goal: 'LOSS', bmi: 25.7, bmrKcalPerDay: 1450, tdeeKcalPerDay: 2100, energyMinKcalPerDay: 1750, energyMaxKcalPerDay: 1900, guidance: 'Planning estimate only.' }));
      return Promise.reject(new Error(`unexpected request ${path}`));
    }));

    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: '制定新计划' }));
    expect(screen.getByRole('radio', { name: '减脂 / 减重' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '生成计划草稿' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '返回当前计划' }));
    expect(await screen.findByText('当前计划已启用')).toBeInTheDocument();
  });

  it('records explicit-unit daily facts and refreshes the selected-day summary', async () => {
    window.history.replaceState({}, '', '/tracking');
    let saved = false;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/auth/csrf') return Promise.resolve(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }));
      if (path === '/api/v1/profile') return Promise.resolve(jsonResponse({ timeZone: 'UTC' }));
      if (path.endsWith('/meals')) return Promise.resolve(jsonResponse({ nutritionSource: 'NONE', meals: [], nutrition: null, mealTotals: null }));
      if (path.startsWith('/api/v1/tracking/days/')) return Promise.resolve(jsonResponse({
        localDate: path.split('/').at(-1),
        metric: saved ? { id: 'metric-1', localDate: path.split('/').at(-1), weightKg: 70.2, steps: 8000, activityMinutes: 45, sleepMinutes: 450, sleepQuality: 4, createdAt: '2026-08-16T12:00:00Z' } : null,
        nutrition: null, trainingSessions: [], trainingMinutes: 0,
      }));
      if (path === '/api/v1/tracking/daily-metrics') {
        saved = true;
        return Promise.resolve(jsonResponse({ record: { id: 'metric-1' }, replayed: false }, 201));
      }
      return Promise.reject(new Error(`unexpected request ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole('heading', { name: '每日执行记录' })).toBeInTheDocument();
    await user.type(await screen.findByLabelText('体重（kg）'), '70.2');
    await user.type(screen.getByLabelText('步数（步）'), '8000');
    await user.click(screen.getByRole('button', { name: '保存身体与活动记录' }));

    expect(await screen.findByText('70.2 kg')).toBeInTheDocument();
    const write = fetchMock.mock.calls.find((call) => call[0] === '/api/v1/tracking/daily-metrics');
    expect(new Headers(write?.[1]?.headers).get('Idempotency-Key')).toBeTruthy();
    expect(JSON.parse(write?.[1]?.body as string)).toMatchObject({ weightKg: 70.2, steps: 8000 });
  });

  it('renders a sparse weekly review as a proposal that does not change the plan', async () => {
    window.history.replaceState({}, '', '/review');
    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/auth/csrf') return Promise.resolve(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }));
      if (path === '/api/v1/tracking/weekly-reviews') return Promise.resolve(jsonResponse({
        replayed: false,
        review: {
          id: 'review-1', planVersionId: 'plan-version-1', windowStart: '2026-08-10', windowEnd: '2026-08-16',
          versionNo: 1, policyVersion: 'DETERMINISTIC_WEEKLY_REVIEW_V1', weightObservationDays: 1,
          nutritionLoggedDays: 2, stepsObservedDays: 2, sleepObservedDays: 1, trainingDays: 1,
          averageWeightKg: 70.2, weightTrendPercent: null, nutritionAdherencePercent: 50,
          averageSteps: 7000, averageSleepMinutes: 420, totalTrainingMinutes: 45,
          recommendation: 'INSUFFICIENT_DATA', proposedEnergyDeltaKcalPerDay: 0,
          reason: 'More observations are required.', createdAt: '2026-08-16T12:00:00Z',
          limitation: 'Proposed changes are not applied automatically.',
        },
      }, 201));
      return Promise.reject(new Error(`unexpected request ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole('heading', { name: '七日回顾' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '生成七日回顾' }));

    expect(await screen.findByRole('heading', { name: '数据不足' })).toBeInTheDocument();
    expect(screen.getByText(/不会自动修改当前计划/)).toBeInTheDocument();
    const request = fetchMock.mock.calls.find((call) => call[0] === '/api/v1/tracking/weekly-reviews');
    expect(JSON.parse(request?.[1]?.body as string)).toEqual({ windowEnd: expect.any(String) });
  });

  it('streams a coach response without sending owner or tool permissions', async () => {
    window.history.replaceState({}, '', '/coach');
    const encoder = new TextEncoder();
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/auth/csrf') return Promise.resolve(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }));
      if (path === '/api/v1/coach/messages/stream') return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('event:metadata\ndata:{"conversationId":"c1","scene":"DAILY_CHECKIN"}\n\n'));
          controller.enqueue(encoder.encode('event:token\ndata:{"sequence":1,"text":"先记录今天的完成情况。"}\n\n'));
          controller.enqueue(encoder.encode('event:completion\ndata:{"conversationId":"c1"}\n\n'));
          controller.close();
        },
      }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
      return Promise.reject(new Error(`unexpected request ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole('heading', { name: '智能教练' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('对话场景'), 'DAILY_CHECKIN');
    await user.type(screen.getByLabelText('你的问题'), '今天应该复盘什么？');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText('先记录今天的完成情况。')).toBeInTheDocument();
    expect(screen.getByText('回复完成')).toBeInTheDocument();
    const streamCall = fetchMock.mock.calls.find((call) => call[0] === '/api/v1/coach/messages/stream');
    expect(JSON.parse(streamCall?.[1]?.body as string)).toEqual(expect.objectContaining({
      scene: 'DAILY_CHECKIN', message: '今天应该复盘什么？',
    }));
    expect(JSON.parse(streamCall?.[1]?.body as string)).not.toHaveProperty('owner');
    expect(JSON.parse(streamCall?.[1]?.body as string)).not.toHaveProperty('permissions');
  });

  it('explains offline coach mode and keeps the core workflow available', async () => {
    window.history.replaceState({}, '', '/coach');
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/coach/capabilities') return Promise.resolve(jsonResponse({ available: false, mode: 'OFFLINE', message: '当前环境未配置 AI 模型' }));
      return Promise.reject(new Error(`unexpected request ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    expect(await screen.findByRole('heading', { name: '智能教练暂不可用' })).toBeInTheDocument();
    expect(screen.getByText(/档案、HBTI 测评、计划、每日记录和七日回顾仍然可以正常使用/)).toBeInTheDocument();
    expect(screen.queryByLabelText('你的问题')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '查看计划' })).toHaveAttribute('href', '/plan');
    expect(screen.getByRole('link', { name: '记录今天' })).toHaveAttribute('href', '/tracking');
    expect(screen.getByRole('link', { name: '查看七日回顾' })).toHaveAttribute('href', '/review');
  });

  it('lets the user cancel an in-flight coach response', async () => {
    window.history.replaceState({}, '', '/coach');
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === '/api/v1/auth/session') return Promise.resolve(jsonResponse(session));
      if (path === '/api/v1/auth/csrf') return Promise.resolve(jsonResponse({ headerName: 'X-XSRF-TOKEN', token: 'csrf-value' }));
      if (path === '/api/v1/coach/messages/stream') return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')));
        },
      }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
      return Promise.reject(new Error(`unexpected request ${path}`));
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(<App />);
    await user.type(await screen.findByLabelText('你的问题'), '停止这次回复');
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    await user.click(await screen.findByRole('button', { name: '停止生成' }));

    expect(await screen.findByText('已停止')).toBeInTheDocument();
    expect(screen.queryByText('回复完成')).not.toBeInTheDocument();
  });
});
