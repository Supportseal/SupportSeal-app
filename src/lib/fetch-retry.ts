/**
 * `fetch` for idempotent reads that should ride out a short network stall
 * instead of surfacing it: a request that fails to connect, hangs past the
 * attempt timeout, or comes back as a gateway error is tried again after a
 * short wait. Anything the server itself answered (2xx, 4xx, a plain 500) is
 * returned as is, and the caller's own abort always wins immediately.
 *
 * Never use it for writes: a timed-out attempt may still have reached the
 * server.
 */
export const FETCH_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000];
export const FETCH_ATTEMPT_TIMEOUT_MS = 10_000;

/** Statuses a proxy or CDN returns when it could not reach the app. */
function isGatewayError(status: number) {
  return status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 524);
}

function abortableSleep(ms: number, signal: AbortSignal | undefined) {
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function fetchWithRetry(
  input: string,
  options: {
    signal?: AbortSignal;
    retryDelaysMs?: readonly number[];
    attemptTimeoutMs?: number;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<Response> {
  const {
    signal,
    retryDelaysMs = FETCH_RETRY_DELAYS_MS,
    attemptTimeoutMs = FETCH_ATTEMPT_TIMEOUT_MS,
    fetchImpl = fetch,
  } = options;

  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    const last = attempt >= retryDelaysMs.length;
    const timeout = new AbortController();
    const timer = setTimeout(
      () => timeout.abort(new DOMException("The request timed out", "TimeoutError")),
      attemptTimeoutMs,
    );
    try {
      const response = await fetchImpl(input, {
        signal: signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal,
      });
      if (last || !isGatewayError(response.status)) return response;
    } catch (error) {
      // The caller gave up (filters changed, unmounted): not a failure to retry.
      if (signal?.aborted || last) throw error;
    } finally {
      clearTimeout(timer);
    }
    await abortableSleep(retryDelaysMs[attempt], signal);
  }
}
