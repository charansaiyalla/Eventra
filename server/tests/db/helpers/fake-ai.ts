import {
  AiProviderError,
  type AiJsonRequest,
  type AiJsonResult,
  type AiProvider,
} from '../../../src/modules/ai/ai-provider.js';

/** A model output object, an Error to throw, or a function of the request. */
type Step = unknown;

/**
 * Test-only AI provider. Queue responses (objects returned as model output,
 * errors thrown) and inspect what was sent. Responses still go through the
 * request's Zod schema, like the real structured-output parser.
 */
export class FakeAiProvider implements AiProvider {
  readonly name = 'fake';
  readonly model = 'fake-model';
  readonly calls: { system: string; user: string }[] = [];
  private readonly queue: Step[] = [];

  next(...steps: Step[]): this {
    this.queue.push(...steps);
    return this;
  }

  generateJson<T>(request: AiJsonRequest<T>): Promise<AiJsonResult<T>> {
    this.calls.push({ system: request.system, user: request.user });
    const step = this.queue.shift();
    if (step === undefined) return Promise.reject(new Error('FakeAiProvider: no response queued'));
    if (step instanceof Error) return Promise.reject(step);
    const raw =
      typeof step === 'function' ? (step as (r: AiJsonRequest<unknown>) => unknown)(request) : step;
    const parsed = request.schema.safeParse(raw);
    if (!parsed.success) {
      return Promise.reject(new AiProviderError('AI_INVALID_OUTPUT', 'schema mismatch'));
    }
    return Promise.resolve({ data: parsed.data, usage: { inputTokens: 1_000, outputTokens: 500 } });
  }
}

export const aiError = (code: AiProviderError['code']) => new AiProviderError(code, code);
