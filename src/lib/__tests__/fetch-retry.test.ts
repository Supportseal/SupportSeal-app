import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchWithRetry } from "@/lib/fetch-retry";

const ok = () => new Response("{}", { status: 200 });
const status = (code: number) => new Response(null, { status: code });

/** A fetch that never answers until its signal aborts, like a stalled link. */
const hang = (_input: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
  });

describe("fetchWithRetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the first answer without waiting", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(ok());
    const response = await fetchWithRetry("/api/inbox", { fetchImpl });
    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a network failure after the configured delays, then succeeds", async () => {
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(ok());
    const result = fetchWithRetry("/api/inbox", { fetchImpl, retryDelaysMs: [1_000, 3_000] });

    await vi.advanceTimersByTimeAsync(999);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect((await result).status).toBe(200);
  });

  it("retries gateway errors but hands back the last one when they persist", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(status(502))
      .mockResolvedValueOnce(status(522))
      .mockResolvedValueOnce(status(504));
    const result = fetchWithRetry("/api/inbox", { fetchImpl, retryDelaysMs: [10, 10] });
    await vi.advanceTimersByTimeAsync(20);
    expect((await result).status).toBe(504);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it.each([401, 404, 500])("does not retry a %i the app itself answered", async (code) => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(status(code));
    const response = await fetchWithRetry("/api/inbox", { fetchImpl });
    expect(response.status).toBe(code);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects with the last error once every attempt failed", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const result = fetchWithRetry("/api/inbox", { fetchImpl, retryDelaysMs: [10, 10] });
    const assertion = expect(result).rejects.toThrow("Failed to fetch");
    await vi.advanceTimersByTimeAsync(20);
    await assertion;
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("gives up on an attempt that hangs and tries again", async () => {
    const fetchImpl = vi.fn().mockImplementationOnce(hang).mockResolvedValueOnce(ok());
    const result = fetchWithRetry("/api/inbox", { fetchImpl, attemptTimeoutMs: 5_000, retryDelaysMs: [100] });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect((await result).status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects with the timeout once the final attempt hangs too", async () => {
    const fetchImpl = vi.fn().mockImplementation(hang);
    const result = fetchWithRetry("/api/inbox", { fetchImpl, attemptTimeoutMs: 1_000, retryDelaysMs: [10, 10] });
    const assertion = expect(result).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(3 * 1_000 + 20);
    await assertion;
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("treats a body that stalls after the headers as a failed attempt", async () => {
    // Headers arrive, then the stream hangs until the attempt is aborted.
    const stalledBody = (_input: unknown, init?: RequestInit) =>
      Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener("abort", () => controller.error(init.signal!.reason), { once: true });
        },
      }), { status: 200 }));
    const fetchImpl = vi.fn()
      .mockImplementationOnce(stalledBody)
      .mockResolvedValueOnce(new Response('{"items":[1]}', { status: 200 }));
    const result = fetchWithRetry("/api/inbox", { fetchImpl, attemptTimeoutMs: 5_000, retryDelaysMs: [100] });
    await vi.advanceTimersByTimeAsync(5_100);
    await expect((await result).json()).resolves.toEqual({ items: [1] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("works where AbortSignal.any does not exist (Safari before 17.4)", async () => {
    const any = AbortSignal.any;
    // @ts-expect-error simulate the older browser
    delete AbortSignal.any;
    try {
      const fetchImpl = vi.fn().mockResolvedValueOnce(ok());
      const response = await fetchWithRetry("/api/inbox", { fetchImpl, signal: new AbortController().signal });
      expect(response.status).toBe(200);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      AbortSignal.any = any;
    }
  });

  it("stops at once when the caller aborts mid-request, without retrying", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn().mockImplementation(hang);
    const result = fetchWithRetry("/api/inbox", { fetchImpl, signal: controller.signal });
    const assertion = expect(result).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    await assertion;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("stops at once when the caller aborts while waiting to retry", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const result = fetchWithRetry("/api/inbox", { fetchImpl, signal: controller.signal, retryDelaysMs: [1_000] });
    const assertion = expect(result).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    await assertion;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
