import { ApiError, invalidResponse, isRecord } from '../api/contract';

export const coachScenes = [
  { value: 'GENERAL_CHAT', label: '一般讨论' },
  { value: 'DAILY_CHECKIN', label: '每日复盘' },
  { value: 'WEEKLY_REVIEW', label: '周回顾解读' },
  { value: 'PLAN_GENERATION', label: '计划讨论' },
  { value: 'HBTI_INTERPRETATION', label: 'HBTI 倾向解读' },
  { value: 'SAFETY_SCREENING', label: '安全边界' },
] as const;
export type CoachScene = (typeof coachScenes)[number]['value'];
export const maxCoachMessageLength = 4000;
export const maxVisibleTurns = 12;

export interface CoachInput {
  conversationId: string;
  scene: CoachScene;
  message: string;
}

export interface CoachReply {
  conversationId: string;
  scene: CoachScene;
  answer: string;
}

export interface CoachTurn {
  id: number;
  sceneLabel: string;
  message: string;
  answer: string;
}

export type CoachAvailability = 'idle' | 'checking' | 'ready' | 'offline' | 'error';

export function coachRequest(input: CoachInput): CoachInput {
  const { conversationId, scene, message } = input;
  if (typeof conversationId !== 'string' || !conversationId.trim() || conversationId.length > 128
      || !coachScenes.some(option => option.value === scene) || !validCoachMessage(message)) {
    throw new ApiError('INVALID_COACH_REQUEST', 'Invalid coach message');
  }
  // Select the three fields explicitly; owner and tool permissions are server concerns.
  return { conversationId, scene, message: message.trim() };
}

export function validCoachMessage(message: unknown): message is string {
  return typeof message === 'string' && message.length <= maxCoachMessageLength && Boolean(message.trim());
}

export function parseCoachReply(value: unknown, input: CoachInput): CoachReply {
  if (!isRecord(value) || value.conversationId !== input.conversationId || value.scene !== input.scene
      || typeof value.answer !== 'string' || !value.answer.trim()) throw invalidResponse();
  return { conversationId: input.conversationId, scene: input.scene, answer: value.answer };
}

export function parseCoachCapabilities(value: unknown) {
  if (!isRecord(value) || typeof value.available !== 'boolean' || typeof value.message !== 'string' || !value.message.trim()) {
    throw invalidResponse();
  }
  const { available, mode, message } = value;
  if (available ? mode !== 'LOCAL' && mode !== 'MINIMAX' : mode !== 'OFFLINE') throw invalidResponse();
  return { available, mode, message };
}

export function coachSendError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return error.code === 'MODEL_CONCURRENCY_LIMIT'
      ? '教练正在处理其他请求，请稍后再发。' : '发送太频繁，请稍后再发。';
    if (error.status === 503) return 'AI 教练暂时不可用，请稍后再试。';
    if (error.code === 'COACH_ID_UNAVAILABLE') return '暂时无法开始对话，请重试。';
    if (error.status === 400 || error.code === 'INVALID_COACH_REQUEST') return '消息格式不正确，请检查后重新发送。';
  }
  return '未能确认教练回复。草稿已保留，请检查网络后决定是否重发。';
}
