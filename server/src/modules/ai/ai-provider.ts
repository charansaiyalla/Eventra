import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';

/** Failure categories every provider maps its errors onto. */
export type AiErrorCode =
  | 'AI_NOT_CONFIGURED'
  | 'AI_TIMEOUT'
  | 'AI_RATE_LIMITED'
  | 'AI_UNAVAILABLE'
  | 'AI_REFUSED'
  | 'AI_INVALID_OUTPUT';

export class AiProviderError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

export interface AiJsonRequest<T> {
  system: string;
  /** Untrusted content goes here only (already delimited by the caller). */
  user: string;
  schema: z.ZodType<T>;
  maxTokens: number;
}

export interface AiJsonResult<T> {
  data: T;
  usage: { inputTokens: number; outputTokens: number };
}

/**
 * Provider-neutral interface the rest of Eventra uses. Swapping providers
 * means adding one implementation; features never import an SDK directly.
 */
export interface AiProvider {
  readonly name: string;
  readonly model: string;
  generateJson<T>(request: AiJsonRequest<T>): Promise<AiJsonResult<T>>;
}

/**
 * Claude through the official Anthropic SDK with structured outputs: the
 * response is constrained to the Zod schema and parsed by the SDK. Timeouts
 * and retries (429 / 5xx / connection errors, max 2) use the SDK's built-in,
 * idempotent request retry; content generation has no side effects, so a
 * retry is always safe.
 */
export class AnthropicProvider implements AiProvider {
  readonly name = 'anthropic';
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    readonly model: string,
    timeoutMs: number,
    baseUrl?: string,
  ) {
    this.client = new Anthropic({
      apiKey,
      timeout: timeoutMs,
      maxRetries: 2,
      ...(baseUrl && { baseURL: baseUrl }),
    });
  }

  async generateJson<T>(request: AiJsonRequest<T>): Promise<AiJsonResult<T>> {
    let response;
    try {
      response = await this.client.messages.parse({
        model: this.model,
        max_tokens: request.maxTokens,
        system: request.system,
        // Copywriting and summaries: moderate reasoning keeps latency and cost down.
        output_config: { effort: 'medium', format: zodOutputFormat(request.schema) },
        messages: [{ role: 'user', content: request.user }],
      });
    } catch (err) {
      if (err instanceof Anthropic.APIConnectionTimeoutError) {
        throw new AiProviderError('AI_TIMEOUT', 'The AI provider took too long to respond');
      }
      if (err instanceof Anthropic.RateLimitError) {
        throw new AiProviderError('AI_RATE_LIMITED', 'The AI provider is rate limiting requests');
      }
      if (
        err instanceof Anthropic.AuthenticationError ||
        err instanceof Anthropic.PermissionDeniedError
      ) {
        throw new AiProviderError(
          'AI_NOT_CONFIGURED',
          'The AI provider rejected the configured credentials',
        );
      }
      if (err instanceof Anthropic.APIError || err instanceof Anthropic.APIConnectionError) {
        throw new AiProviderError('AI_UNAVAILABLE', 'The AI provider is unavailable');
      }
      // The SDK throws when the structured output can't be parsed.
      throw new AiProviderError('AI_INVALID_OUTPUT', 'The AI response could not be read');
    }
    const usage = {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
    if (response.stop_reason === 'refusal') {
      throw Object.assign(new AiProviderError('AI_REFUSED', 'The AI declined this request'), {
        usage,
      });
    }
    if (response.stop_reason === 'max_tokens' || !response.parsed_output) {
      throw Object.assign(
        new AiProviderError('AI_INVALID_OUTPUT', 'The AI response was incomplete'),
        { usage },
      );
    }
    return { data: response.parsed_output, usage };
  }
}
