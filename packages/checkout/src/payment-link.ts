/**
 * Payment link flow: the browser asks YOUR backend for a payment link URL, sends the customer there, and on the way
 * back polls YOUR backend for the payment status without ever blocking the customer.
 *
 * The backend creates or fetches the link with its backend SDK (`paymentLinks.getOrCreate` and, for a reusable
 * link, `paymentLinks.createSession` to set this payment's amount, title or reference) and returns `{ url }`. The
 * browser never talks to MainMoney.
 */

import { ConfigurationException, MerchantBackendException, isTerminalStatus, type StatusPayload } from "@mainmoneyapp/js-core";
import { decodeJson } from "@mainmoneyapp/js-http";

import { pollStatus } from "./poll.js";

const STORAGE_KEY = "mm_pending_payment_links";
const DEFAULT_WAIT_MS = 15_000;
const DEFAULT_INTERVAL_MS = 1_000;
/** A pending payment stops being resumed after this long (the hosted link itself may live longer). */
const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;

export type StartPaymentLinkOptions = {
  /** Your backend route that creates or fetches the link and answers `{ url }`. */
  linkUrl: string;
  /** Sent as the JSON body: your order context (reference, amount, title...). The backend decides what to trust. */
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  /** Navigation hook; defaults to `window.location.assign`. */
  redirect?: (url: string) => void;
  /** Remembered so `resumePaymentLinks` can keep polling after the customer comes back. */
  pending?: { reference: string; pollUrl: string; pollHeaders?: Record<string, string> };
};

export type PaymentLinkTarget = { url: string };

/** Ask the backend for the link URL and send the customer to it. Resolves with the URL it redirected to. */
export async function startPaymentLink(options: StartPaymentLinkOptions): Promise<PaymentLinkTarget> {
  if (options.linkUrl.trim() === "") {
    throw new ConfigurationException("linkUrl is required");
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(options.linkUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...options.headers },
    body: JSON.stringify(options.body ?? {}),
  });
  const payload = decodeJson<{ url?: unknown }>(response.status, await response.text());
  const url = typeof payload.url === "string" ? payload.url : "";
  if (!/^https:\/\//i.test(url)) {
    throw new MerchantBackendException("The backend did not return an https payment link url.", response.status);
  }
  if (options.pending) {
    rememberPending(options.pending);
  }
  (options.redirect ?? ((target: string) => window.location.assign(target)))(url);
  return { url };
}

export type AwaitPaymentLinkOptions = {
  /** Your backend status route; called with `reference` and `operation=payment_link` query parameters. */
  pollUrl: string;
  pollHeaders?: Record<string, string>;
  /** Your reference for the payment (the link's or the payment's `merchant_reference`). */
  reference: string;
  fetchImpl?: typeof fetch;
  intervalMs?: number;
  /**
   * How long to wait for a final status before moving on (default 15000 ms). The customer is never blocked longer:
   * when it elapses `onContinue` fires and polling carries on in the background.
   */
  maxWaitMs?: number;
  signal?: AbortSignal;
  onStatus?: (status: StatusPayload) => void;
  /** Final status reached (within the wait, or later in the background). */
  onSettled: (status: StatusPayload) => void;
  /** The wait elapsed without a final status: send the customer on (thank-you / "we will confirm" page). */
  onContinue?: (status: StatusPayload) => void;
};

export type PaymentLinkWait = {
  /** The status when the wait ended and whether it is final. */
  result: Promise<{ status: StatusPayload; settled: boolean }>;
  /** Stops all polling, including the background part. */
  cancel: () => void;
};

/**
 * Poll for the payment status without blocking: resolves as soon as the status is final, or after `maxWaitMs`
 * (then `onContinue` fires and the same polling keeps running until it is final or `cancel()` is called).
 */
export function awaitPaymentLink(options: AwaitPaymentLinkOptions): PaymentLinkWait {
  const controller = new AbortController();
  options.signal?.addEventListener("abort", () => controller.abort(), { once: true });
  let latest: StatusPayload = { status: "PENDING" };
  let settled = false;
  let continued = false;
  let release: (value: { status: StatusPayload; settled: boolean }) => void = () => {};
  const result = new Promise<{ status: StatusPayload; settled: boolean }>((resolve) => {
    release = resolve;
  });

  const timer = setTimeout(() => {
    if (!settled && !continued) {
      continued = true;
      options.onContinue?.(latest);
      release({ status: latest, settled: false });
    }
  }, options.maxWaitMs ?? DEFAULT_WAIT_MS);

  void pollStatus({
    pollUrl: options.pollUrl,
    pollHeaders: options.pollHeaders ?? {},
    fetchImpl: options.fetchImpl ?? fetch,
    reference: options.reference,
    operation: "payment_link",
    intervalMs: options.intervalMs ?? DEFAULT_INTERVAL_MS,
    signal: controller.signal,
    onResponse: (status) => {
      latest = status;
      options.onStatus?.(status);
    },
  })
    .then((status) => {
      if (isTerminalStatus(String(status.status))) {
        settled = true;
        clearTimeout(timer);
        forgetPending(options.reference);
        options.onSettled(status);
        release({ status, settled: true });
      }
    })
    .catch(() => {
      // aborted by cancel(): nothing left to report
      clearTimeout(timer);
      release({ status: latest, settled });
    });

  return {
    result,
    cancel: () => {
      clearTimeout(timer);
      controller.abort();
    },
  };
}

export type ResumePaymentLinksOptions = {
  fetchImpl?: typeof fetch;
  intervalMs?: number;
  onSettled: (reference: string, status: StatusPayload) => void;
  signal?: AbortSignal;
};

/**
 * Call on every page load of your site: payments started with `startPaymentLink({ pending })` whose status was not
 * final yet keep being polled here, so the customer who already moved on is still told the outcome.
 */
export function resumePaymentLinks(options: ResumePaymentLinksOptions): () => void {
  const waits = readPending().map((entry) =>
    awaitPaymentLink({
      pollUrl: entry.pollUrl,
      pollHeaders: entry.pollHeaders,
      reference: entry.reference,
      fetchImpl: options.fetchImpl,
      intervalMs: options.intervalMs,
      signal: options.signal,
      maxWaitMs: RESUME_WINDOW_MS,
      onSettled: (status) => options.onSettled(entry.reference, status),
    }),
  );
  return () => waits.forEach((wait) => wait.cancel());
}

type PendingEntry = { reference: string; pollUrl: string; pollHeaders?: Record<string, string>; startedAt: number };

function readPending(): PendingEntry[] {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? "[]") as PendingEntry[];
    const now = Date.now();
    return Array.isArray(raw) ? raw.filter((entry) => now - entry.startedAt < RESUME_WINDOW_MS) : [];
  } catch {
    return [];
  }
}

function writePending(entries: PendingEntry[]): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // storage unavailable (private mode): the payment is simply not resumed
  }
}

function rememberPending(entry: Omit<PendingEntry, "startedAt">): void {
  writePending([...readPending().filter((item) => item.reference !== entry.reference), { ...entry, startedAt: Date.now() }]);
}

function forgetPending(reference: string): void {
  writePending(readPending().filter((item) => item.reference !== reference));
}
