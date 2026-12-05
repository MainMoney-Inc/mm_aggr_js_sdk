import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { awaitPaymentLink, resumePaymentLinks, startPaymentLink } from "../packages/checkout/src/payment-link.ts";

function scripted(bodies: unknown[]): { fetchImpl: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  let index = 0;
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    const body = bodies[Math.min(index, bodies.length - 1)];
    index += 1;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("startPaymentLink", () => {
  it("asks the backend for the link and redirects to its https url", async () => {
    const redirected: string[] = [];
    let sent: { url: string; body: string } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      sent = { url, body: String(init.body) };
      return new Response(JSON.stringify({ url: "https://pay.example/l/abc?s=signed" }), { status: 200 });
    }) as unknown as typeof fetch;

    const target = await startPaymentLink({
      linkUrl: "https://shop.example/payment-link",
      body: { order: 42 },
      fetchImpl,
      redirect: (url) => redirected.push(url),
    });

    expect(target.url).toBe("https://pay.example/l/abc?s=signed");
    expect(redirected).toEqual(["https://pay.example/l/abc?s=signed"]);
    expect(sent).toEqual({ url: "https://shop.example/payment-link", body: JSON.stringify({ order: 42 }) });
  });

  it("refuses a backend answer that is not an https url", async () => {
    const { fetchImpl } = scripted([{ url: "javascript:alert(1)" }]);
    await expect(
      startPaymentLink({ linkUrl: "https://shop.example/pl", fetchImpl, redirect: () => {} }),
    ).rejects.toThrow(/https payment link/);
  });
});

describe("awaitPaymentLink", () => {
  const base = { pollUrl: "https://shop.example/status", reference: "ORD-42", intervalMs: 1 };

  it("settles as soon as the status is final", async () => {
    const { fetchImpl, calls } = scripted([{ status: "PENDING" }, { status: "SUCCESS" }]);
    const settled: string[] = [];
    const wait = awaitPaymentLink({ ...base, fetchImpl, onSettled: (s) => settled.push(String(s.status)) });
    const outcome = await wait.result;
    expect(outcome).toMatchObject({ settled: true, status: { status: "SUCCESS" } });
    expect(settled).toEqual(["SUCCESS"]);
    expect(calls[0]).toContain("operation=payment_link");
  });

  it("does not block: moves on after the wait and keeps polling until the payment is final", async () => {
    let step = 0;
    const fetchImpl = (async () => {
      step += 1;
      return new Response(JSON.stringify({ status: step < 25 ? "PENDING" : "SUCCESS" }), { status: 200 });
    }) as unknown as typeof fetch;
    const events: string[] = [];
    const wait = awaitPaymentLink({
      ...base,
      fetchImpl,
      maxWaitMs: 5,
      onContinue: () => events.push("continue"),
      onSettled: () => events.push("settled"),
    });
    expect(await wait.result).toMatchObject({ settled: false });
    expect(events).toEqual(["continue"]);
    await vi.waitFor(() => expect(events).toEqual(["continue", "settled"]));
  });

  it("stops polling on cancel", async () => {
    const { fetchImpl, calls } = scripted([{ status: "PENDING" }]);
    const wait = awaitPaymentLink({ ...base, fetchImpl, onSettled: () => {} });
    await new Promise((resolve) => setTimeout(resolve, 10));
    wait.cancel();
    const seen = calls.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls.length).toBeLessThanOrEqual(seen + 1);
  });
});

describe("resumePaymentLinks", () => {
  it("keeps polling a payment started before the customer left, and forgets it once final", async () => {
    const redirected: string[] = [];
    const startFetch = (async () => new Response(JSON.stringify({ url: "https://pay.example/l/abc" }), { status: 200 })) as unknown as typeof fetch;
    await startPaymentLink({
      linkUrl: "https://shop.example/pl",
      fetchImpl: startFetch,
      redirect: (url) => redirected.push(url),
      pending: { reference: "ORD-42", pollUrl: "https://shop.example/status" },
    });
    expect(store.get("mm_pending_payment_links")).toContain("ORD-42");

    const { fetchImpl } = scripted([{ status: "PENDING" }, { status: "SUCCESS" }]);
    const settled: Array<[string, string]> = [];
    resumePaymentLinks({ fetchImpl, intervalMs: 1, onSettled: (reference, status) => settled.push([reference, String(status.status)]) });
    await vi.waitFor(() => expect(settled).toEqual([["ORD-42", "SUCCESS"]]));
    expect(JSON.parse(store.get("mm_pending_payment_links") ?? "[]")).toEqual([]);
  });
});
