import { setTimeout as delay } from 'node:timers/promises';

export type Schema = {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean';
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: string[];
};
export type ModelInput = { instructions: string; context: unknown; schema: Schema; signal?: AbortSignal };
export interface Reasoner { name: string; generate(input: ModelInput): Promise<unknown> }

type GenerateContentResponse = {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
};

export const defaultModel = 'gemini-3.5-flash-lite';
const attemptTimeout = 15000;

export class GeminiError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

export function geminiFailure(error: unknown) {
  return error instanceof GeminiError ? error.message : 'Gemini request or structured response failed.';
}

function requestFailure(error: unknown, timedOut: boolean) {
  if (error instanceof GeminiError) return error;
  if (timedOut) return new GeminiError('Gemini request timed out.', true);
  if (error instanceof SyntaxError) return new GeminiError('Gemini returned malformed JSON.');
  const cause = error instanceof Error ? error.cause as NodeJS.ErrnoException | undefined : undefined;
  if (cause?.code === 'EAI_AGAIN' || cause?.code === 'ENOTFOUND') {
    return new GeminiError('Gemini API hostname could not be resolved.', true);
  }
  return new GeminiError('Gemini API could not be reached.', true);
}

export class GeminiReasoner implements Reasoner {
  readonly name: string;
  private readonly key: string;
  readonly model: string;
  private lastSuccess?: string;
  private lastFailure?: string;

  status() {
    return { model: this.model, state: this.lastFailure ? 'error' : this.lastSuccess ? 'ready' : 'unverified',
      lastSuccess: this.lastSuccess, lastError: this.lastFailure };
  }
  private readonly request: typeof fetch;

  constructor(key: string, model = defaultModel, request: typeof fetch = fetch) {
    this.key = key.trim();
    this.model = model.trim().replace(/^models\//, '') || defaultModel;
    this.request = request;
    if (!this.key) throw new GeminiError('GEMINI_API_KEY is empty.');
    if (!/^[a-zA-Z0-9._-]+$/.test(this.model)) throw new GeminiError('GEMINI_MODEL is not a valid Gemini model ID.');
    this.name = 'Gemini · ' + this.model;
  }

  async generate(input: ModelInput): Promise<unknown> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`;
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: input.instructions }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(input.context) }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: input.schema, maxOutputTokens: 2048 }
    });

    for (const attempt of [1, 2]) {
      input.signal?.throwIfAborted();
      const deadline = AbortSignal.timeout(attemptTimeout);
      const signal = input.signal ? AbortSignal.any([input.signal, deadline]) : deadline;
      try {
        const response = await this.request(url, {
          method: 'POST', headers: { 'x-goog-api-key': this.key, 'content-type': 'application/json' },
          signal, body, redirect: 'error'
        });
        if (!response.ok) {
          void response.body?.cancel().catch(() => {});
          const status = response.status;
          const guidance = status === 404 ? ' Check GEMINI_MODEL and this project’s model access.' :
            status === 401 || status === 403 ? ' Check GEMINI_API_KEY and its API permissions.' : '';
          throw new GeminiError(`Gemini returned HTTP ${status} for ${this.model} on v1beta generateContent.${guidance}`,
            status === 408 || status === 429 || status >= 500);
        }

        const data = await response.json() as GenerateContentResponse | null;
        const candidate = data?.candidates?.[0];
        const parts = candidate?.content?.parts;
        const answer = Array.isArray(parts) ? parts.filter(part => !part?.thought).map(part => part?.text ?? '').join('') : '';
        if (!answer || (candidate?.finishReason && candidate.finishReason !== 'STOP')) {
          throw new GeminiError('Gemini returned no complete structured answer.');
        }
        const parsed: unknown = JSON.parse(answer);
        this.lastSuccess = new Date().toISOString();
        this.lastFailure = undefined;
        return parsed;
      } catch (error) {
        input.signal?.throwIfAborted();
        const failure = requestFailure(error, deadline.aborted);
        if (attempt === 2 || !failure.retryable) {
          this.lastFailure = failure.message;
          throw failure;
        }
        await delay(250, undefined, { signal: input.signal });
      }
    }
    throw new GeminiError('Gemini retry limit reached.');
  }
}
