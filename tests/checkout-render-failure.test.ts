// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { Emitter, createSession } from "../packages/core/src/index.ts";
import { createCheckout, mountCheckout } from "../packages/checkout/src/index.ts";
import { MockFetch } from "./mock-fetch.ts";

async function setup() {
  const mock = new MockFetch();
  mock.enqueue(200, [{ code: "CD", name: "DR Congo", phone_code: "243", flag: null }]);
  mock.enqueue(200, {});
  mock.enqueue(200, []);
  const session = createSession({ merchantBackendUrl: "https://shop.example/p", fetch: mock.fetch });
  const checkout = createCheckout(session, { operation: "deposit", pollStatus: false, amount: "10", currency: "USD" });
  return checkout;
}

describe("render failure", () => {
  it("never leaves the host empty and offers a retry", async () => {
    const checkout = await setup();
    let broken = false;
    const failing = {
      ...checkout,
      t: (key: string, params?: Record<string, string | number>) => {
        if (broken && key === "processingFee") {
          throw new Error("boom");
        }
        return checkout.t(key as never, params as never);
      },
    } as typeof checkout;
    const el = document.createElement("div");
    document.body.append(el);
    const errors: unknown[] = [];
    const onError = vi.fn((e: ErrorEvent) => {
      errors.push(e.error);
      e.preventDefault();
    });
    window.addEventListener("error", onError);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mountCheckout(el, failing);
    await checkout.loadCountries();
    expect(el.querySelector(".mm-form")).not.toBeNull();
    broken = true;
    await checkout.setAmount("20");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(el.querySelector(".mm-retry .mm-error")?.textContent).toBe("boom");
    expect(el.querySelector(".mm-retry button")).not.toBeNull();
    broken = false;
    el.querySelector<HTMLButtonElement>(".mm-retry button")?.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(el.querySelector(".mm-form")).not.toBeNull();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    window.removeEventListener("error", onError);
  });
});

describe("Emitter", () => {
  it("keeps notifying the other listeners when one throws", async () => {
    const emitter = new Emitter();
    const seen: number[] = [];
    const spy = vi.fn();
    process.on("uncaughtException", spy);
    emitter.on("x", () => {
      throw new Error("bad listener");
    });
    emitter.on("x", () => seen.push(1));
    expect(() => emitter.emit("x", 1)).not.toThrow();
    expect(seen).toEqual([1]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    process.off("uncaughtException", spy);
  });
});
