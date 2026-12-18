/**
 * `fetch` for idempotent reads that should ride out a short network stall
 * instead of surfacing it: a request that fails to connect, hangs past the
 * attempt timeout, or comes back as a gateway error is tried again after a
 * short wait. Anything the server itself answered (2xx, 4xx, a plain 500) is
 * returned, a 2xx with its body already read (so a stall mid-body counts as a
 * failed attempt), and the caller's own abort always wins immediately.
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
    // One controller per attempt, aborted by its timeout or by the caller.
    // (`AbortSignal.any` would do this, but Safari only has it from 17.4.)
    const controller = new AbortController();
    const onCallerAbort = () => controller.abort(signal!.reason);
    signal?.addEventListener("abort", onCallerAbort, { once: true });
    const timer = setTimeout(
      () => controller.abort(new DOMException("The request timed out", "TimeoutError")),
      attemptTimeoutMs,
    );
    try {
      const response = await fetchImpl(input, { signal: controller.signal });
      if (last || !isGatewayError(response.status)) {
        if (!response.ok || response.body === null) return response;
        // Headers can arrive before a stall: read the body inside the attempt
        // so the timeout and the retries cover it too.
        const body = await response.arrayBuffer();
        return new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      }
    } catch (error) {
      // The caller gave up (filters changed, unmounted): not a failure to retry.
      if (signal?.aborted || last) throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCallerAbort);
    }
    await abortableSleep(retryDelaysMs[attempt], signal);
  }
}
