// Only locally authored validation messages may be displayed. Do not surface exceptions from APIs or the runtime.
export class FormValidationError extends Error {}

export function formError(error: unknown): string {
  return error instanceof FormValidationError ? error.message : '暂时无法校验，请核对填写内容后重试。';
}
