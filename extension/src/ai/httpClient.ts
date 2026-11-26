// Shared non-streaming HTTP completion execution for the API providers.
// Cancellation aborts the underlying request via AbortController.

import { CancellationLike, FetchFn } from './aiProvider';
import { ExtractedCompletion, HttpRequestSpec } from './requestBuilders';
import { t } from '../system/l10n';

export const defaultFetch: FetchFn = (url, init) =>
  (globalThis as { fetch: FetchFn }).fetch(url, init);

/** What went wrong, for code that classifies a failure without reading its
 *  (translatable) message. */
export interface AiHttpFailure {
  aiCode: 'unreachable' | 'http' | 'not-json' | 'no-answer' | 'no-text';
  aiStatus?: number;
}

function httpFailure(
  message: string,
  aiCode: AiHttpFailure['aiCode'],
  extra: { status?: number; cause?: unknown } = {},
): Error {
  const error = new Error(message, extra.cause === undefined ? undefined : { cause: extra.cause });
  return Object.assign(error, { aiCode, aiStatus: extra.status });
}

/** Reads a fetch failure (no HTTP response at all) as something a user can
 *  act on: usually a server that is not running or not reachable. */
function connectionError(url: string, error: unknown): Error {
  if (error instanceof Error && error.name === 'AbortError') return error;
  let origin = url;
  try {
    origin = new URL(url).origin;
  } catch {
    // keep the raw url
  }
  const reason = error instanceof Error ? error.message : String(error);
  return httpFailure(t('could not reach {0} ({1})', origin, reason), 'unreachable', {
    cause: error,
  });
}

export async function executeHttpCompletion(
  spec: HttpRequestSpec,
  extract: (response: unknown) => ExtractedCompletion,
  fetchFn: FetchFn,
  token?: CancellationLike,
): Promise<string> {
  const controller = new AbortController();
  const sub = token?.onCancellationRequested(() => controller.abort());
  if (token?.isCancellationRequested) {
    sub?.dispose();
    throw new Error('cancelled');
  }
  try {
    let response: Awaited<ReturnType<FetchFn>>;
    try {
      response = await fetchFn(spec.url, {
        method: 'POST',
        headers: spec.headers,
        body: JSON.stringify(spec.body),
        signal: controller.signal,
      });
    } catch (error) {
      throw connectionError(spec.url, error);
    }
    const raw = await response.text();
    if (!response.ok) {
      throw httpFailure(
        t('AI request failed (HTTP {0}): {1}', response.status, raw.slice(0, 300)),
        'http',
        { status: response.status },
      );
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw httpFailure(t('AI response was not JSON: {0}', raw.slice(0, 200)), 'not-json');
    }
    const { text, problem } = extract(json);
    if (problem) throw httpFailure(t('No answer: {0}.', problem), 'no-answer');
    if (!text) throw httpFailure(t('AI response contained no completion text'), 'no-text');
    return text;
  } finally {
    sub?.dispose();
  }
}

/** GETs a JSON document with a timeout, for the reachability probes. */
export async function fetchJson(
  url: string,
  fetchFn: FetchFn,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, { method: 'GET', headers, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return JSON.parse(await response.text());
  } finally {
    clearTimeout(timer);
  }
}
