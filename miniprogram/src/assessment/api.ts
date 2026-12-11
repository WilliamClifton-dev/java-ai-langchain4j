import { ApiError, invalidResponse, isRecord } from '../api/contract';
import { ApiResponse, BusinessRequest } from '../api/http';

const path = '/api/v1/assessments/hbti';
// The API reads an explicit published version; there is no latest-definition endpoint.
export const currentDefinitionVersion = '1.0.0';
const englishLimitation = 'HBTI is an exploratory behavioral tendency assessment, not a diagnosis.';
const limitation = (value: unknown) => {
  const text = requiredText(value);
  return text === englishLimitation ? 'HBTI 是探索性的行为倾向测评，不用于诊断。' : text;
};

function requiredText(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw invalidResponse();
  return value;
}
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalidResponse();
  return value;
}
function rows<T>(value: unknown, parse: (row: Record<string, unknown>) => T, key: (row: T) => string): T[] {
  if (!Array.isArray(value) || !value.length) throw invalidResponse();
  const entries = value.map(row => {
    if (!isRecord(row)) throw invalidResponse();
    return parse(row);
  });
  if (new Set(entries.map(key)).size !== entries.length) throw invalidResponse();
  return entries;
}

function parseDefinition(data: unknown, version: string) {
  if (!isRecord(data) || data.version !== version) throw invalidResponse();
  const min = number(data.answerMin), max = number(data.answerMax);
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min >= max || max - min > 20) throw invalidResponse();
  return { version, name: requiredText(data.displayName), limitation: limitation(data.limitation),
    scale: Array.from({ length: max - min + 1 }, (_, i) => min + i),
    items: rows(data.items, row => ({ key: requiredText(row.itemKey), title: requiredText(row.titleZh),
      hint: typeof row.hintZh === 'string' ? row.hintZh : '' }), row => row.key),
    dimensions: rows(data.dimensions, row => ({ code: requiredText(row.code), leftPole: requiredText(row.leftPole),
      rightPole: requiredText(row.rightPole), leftLabel: requiredText(row.leftLabel), rightLabel: requiredText(row.rightLabel),
      description: requiredText(row.descriptionZh) }), row => row.code),
  };
}

function parseResult(data: unknown) {
  if (!isRecord(data)) throw invalidResponse();
  const definitionVersion = requiredText(data.definitionVersion);
  if (!/^\d+\.\d+\.\d+$/.test(definitionVersion)) throw invalidResponse();
  return { id: requiredText(data.id), definitionVersion, scoringRuleVersion: requiredText(data.scoringRuleVersion),
    typeCode: requiredText(data.typeCode), limitation: limitation(data.limitation), completedAt: requiredText(data.completedAt),
    dimensions: rows(data.dimensions, row => ({ code: requiredText(row.dimensionCode), chosenPole: requiredText(row.chosenPole),
      leftScore: number(row.leftScore), rightScore: number(row.rightScore) }), row => row.code),
  };
}

export type Definition = ReturnType<typeof parseDefinition>;
type Result = ReturnType<typeof parseResult>;
export type Submission = { definitionVersion: string; answers: { itemKey: string; value: number }[] };

export function presentResult(result: Result, definition: Definition | null) {
  if (definition && definition.version !== result.definitionVersion) throw invalidResponse();
  return { ...result, labelsUnavailable: !definition, dimensions: result.dimensions.map(score => {
    const dimension = definition?.dimensions.find(row => row.code === score.code);
    if (definition && (!dimension || ![dimension.leftPole, dimension.rightPole].includes(score.chosenPole))) throw invalidResponse();
    return { ...score, leftLabel: dimension?.leftLabel ?? '左侧', rightLabel: dimension?.rightLabel ?? '右侧',
      chosenLabel: dimension ? (score.chosenPole === dimension.leftPole ? dimension.leftLabel : dimension.rightLabel) : score.chosenPole,
      description: dimension?.description ?? '' };
  }) };
}
export type ResultView = ReturnType<typeof presentResult>;

export function createHbtiApi(request: (options: BusinessRequest) => Promise<ApiResponse<unknown>>) {
  return {
    async definition(version = currentDefinitionVersion) {
      return parseDefinition((await request({ path: `${path}/definitions/${version}` })).data, version);
    },
    async current() {
      try {
        return parseResult((await request({ path: `${path}/results/current` })).data);
      } catch (error) {
        if (isNotFound(error, 'ASSESSMENT_RESULT_NOT_FOUND')) return null;
        throw error;
      }
    },
    async submit(body: Submission, key: string) {
      const { status, data } = await request({ path: `${path}/submissions`, method: 'POST', data: body, idempotencyKey: key });
      if ((status !== 200 && status !== 201) || !isRecord(data) || data.replayed !== (status === 200)) throw invalidResponse();
      const result = parseResult(data.result);
      if (result.definitionVersion !== body.definitionVersion) throw invalidResponse();
      return { result, replayed: data.replayed };
    },
  };
}

export const isNotFound = (error: unknown, code: string) => error instanceof ApiError && error.status === 404 && error.code === code;

export function keepsSubmission(error: unknown) {
  return !(error instanceof ApiError) || error.status === 408 || error.status >= 500 ||
    ['NETWORK_ERROR', 'INVALID_RESPONSE', 'REQUEST_ALREADY_IN_FLIGHT'].includes(error.code);
}

export function assessmentError(error: unknown, writing = false) {
  const code = error instanceof ApiError ? error.code : '';
  switch (code) {
    case 'ASSESSMENT_DEFINITION_NOT_FOUND': return '测评题库暂不可用，请稍后重试。';
    case 'INVALID_ASSESSMENT_ANSWERS': return '提交的答案未通过校验，请检查作答后再提交。';
    case 'INVALID_ASSESSMENT_REQUEST':
    case 'VALIDATION_ERROR': return '测评提交未通过校验，请检查答案后再提交。';
    case 'REQUEST_ALREADY_IN_FLIGHT': return '本次测评仍在处理中，请稍后重试同一次提交。';
    case 'IDEMPOTENCY_CONFLICT': return '本次提交与已有测评冲突，请先查看最新结果，再决定是否重测。';
    case 'PROFILE_REQUIRED': return '请先完善个人档案，再进行 HBTI 测评。';
    case 'API_NOT_CONFIGURED': return '小程序服务连接尚未配置。';
    default: return writing && keepsSubmission(error) ? '提交结果尚未确认，请重试本次提交。' :
      writing ? '暂时无法提交测评，请稍后重试。' : '暂时无法读取测评，请稍后重试。';
  }
}
