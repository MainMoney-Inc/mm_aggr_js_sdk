# Changelog

## Unreleased

- Docs: payment link `redirect_url` guide: https only, allowed redirect hosts (`payment_link_redirect_hosts`), the `status`/`reference`/`attempt_id` parameters the hosted page appends, the new **Return to merchant** button on stalled or failed payments, and the rule to never trust the redirect status (confirm through the API or the webhook).

## 0.3.0

- Checkout: payment link flow helpers. `startPaymentLink` asks your backend for a link url and redirects (https only);
  `awaitPaymentLink` follows the payment through your backend without blocking: it resolves when the status is final or
  after `maxWaitMs`, then keeps polling in the background; `resumePaymentLinks` keeps following payments the customer
  left behind, on any page of your site. The browser never calls MainMoney.
- Docs: payment link guide covers the non-blocking flow and the API-type card option (generic reusable free-amount
  link, amount set per payment through a session).

## 0.2.4

- Fix (checkout): a failure while drawing the form no longer leaves the widget blank. The previous form was cleared
  before the new one was built, so any error during the rebuild (swallowed by the widget's own promise handlers) left
  an empty host with no message. The widget now shows the error with its retry button (`onRetry` when given) and logs
  the cause with `console.error`.
- Fix (core): an error thrown by one `subscribe` listener no longer stops the other listeners or aborts the checkout
  step that emitted the event (lookup, fees, payment). It is reported as an uncaught error instead.

## 0.2.3

- Fix (checkout): when the fee lookup for the selected provider or market fails (no fee or quote available, or a provider
  fee error), the form stays open with the error shown and Pay is disabled, instead of surfacing a fatal error.

## 0.2.2

- Checkout: when a provider accepts several markets, the customer picks the currency from a designed dropdown (market
  flag + ISO code) listing only that provider's currencies. The fee box shows the amount, the converted amount in the
  provider's currency (from the backend quote, never computed in the browser) and the exchange rate; the pay total is
  never shown in the wrong currency while a quote is pending. Provider currency lists are normalised (case, duplicates).

## 0.2.1

- Docs: complete guides under `docs/` (architecture, session creation, merchant backend path contract with the PHP,
  Python and Node SDK method for each route, deposit and payout flows, card and MainMoney tabs, payment links,
  MainMoney Rails sellers, theming and i18n, snapshot/method/error reference, CORS and troubleshooting, security) and
  framework guides for vanilla JS, React, Vue, Angular and Next.js/SSR. `README.md` keeps install and quick start and
  links to them. The README quick start code block was missing its closing fence.
- Fix (Angular): the `colorScheme` input no longer defaults to `"auto"`; unset, it keeps the scheme given to `createCheckout`.
- Docs fixes: CSS colour variables are declared on the mount element, so they must be overridden there (or with a more
  specific selector), not on an ancestor; `fee_bearer` does not change the deposit amount; the fee box never shows what
  the merchant receives; backend checkout preferences colours win over `createSession({ theme })`.
- Fix: `VERSION` exported by `@mainmoneyapp/js-core` said `0.1.3`; it now matches the package version (covered by a test).

## 0.2.0

- Fix: the provider lookup (`match-provider`) is now one request per number. The debounce, blur and `pay()` share the
  request in flight, a slower answer for a number the customer already replaced is dropped, and a failing limits or
  fees call no longer discards the match. A blur fired by the widget's own re-render no longer starts a lookup.
- Fix (CORS): the browser no longer sends a custom `Idempotency-Key` header on deposits and payouts by default. It made
  every payment fail the CORS preflight on backends that only allow `Content-Type` and `Authorization`. The
  `reference` in the body already makes the call idempotent. Opt back in with `createCheckout({ idempotencyHeader: true })`
  once your backend allows the header.
- Angular: `CheckoutWizardComponent` runs the widget outside the Angular zone (status polling and the lookup debounce
  no longer trigger a change-detection pass each), clears its DOM on destroy, and gains `layout`, `defaultCountry` and
  `links` inputs.
- Docs: CORS and troubleshooting guide, Angular guidance.

## 0.1.5

- v0.1.4 was tagged but never published (workspace dependency pins still named 0.1.3); this release carries its changes. Internal `@mainmoneyapp/js-*` pins are bumped together.

- Security: `joinUrl` trims slashes in linear time (CodeQL `js/polynomial-redos`).
- Security: dependency updates (vite, vitest 4, fast-uri, source-map-js, tinypool); the Angular wrapper and example build on Angular 21.
- Workflows declare least-privilege `permissions: contents: read` (CodeQL).

## 0.1.3

- Fix: `match-provider` and `canPay` used the bare local number until a provider was selected. Mobile money
  numbers are now always normalised to `<dial code><national>` (`987805910`, `0987805910`, `+243987805910` all give
  `243987805910`); changing the country repeats the lookup for a typed number.
- `createSession({ currency, lockCurrency })` set the defaults for `createCheckout`; documented and tested that the
  cart `currency` is kept while `payCurrency` follows the provider through a quote.
- Dark mode and live theming: `colorScheme` option (`light` | `dark` | `auto`, default `auto`, or a `{ get, subscribe }`
  signal), `Checkout.setColorScheme()`, `CheckoutSnapshot.colorScheme` / `resolvedColorScheme`. `auto` follows
  `prefers-color-scheme` live and unsubscribes on `close()`. Switching does not re-render the form.
- Every colour in `styles.css` is a CSS variable (`--mm-color-surface|ink|muted|line|input-bg|error|success`, ...)
  with a light, a dark and an auto palette (WCAG AA). Provider logo tiles keep a light surface.
- Layout: the widget fills its parent (no `max-width`); `--mm-max-width`, `--mm-padding`, `--mm-radius`;
  `variant: "embedded"`; provider tiles and fee box reflow with container queries.
- Angular `CheckoutWizardComponent` now uses signal inputs (`checkout`, `logoUrl`, `colorScheme`, `variant`);
  peer range is Angular `>=17.2`. React and Vue wizards take `colorScheme` and `variant` props.
- Re-exported `ColorScheme`, `ColorSchemeSource`, `CheckoutVariant` from `@mainmoneyapp/js-checkout`.

Also in this release (previously unreleased):

- Checkout keeps the cart currency: `currency` fixes the amount's currency and the widget only chooses the
  currency the customer pays in (`payCurrency`), through a `payment_currency` fee quote. When there is no quote
  it falls back to the cart currency with "Conversion between {from} and {to} is not available".
- Pay currency selector shown even when the amount is locked; fee box shows the converted amounts and the rate.
- Failed payments: new `error` step with only the reason and a Retry button; `onRetry` lets hosts start a new
  session, otherwise Retry resubmits with a `-r<N>` reference and Idempotency-Key suffix.
- `customerEmail` option pre-fills the receipt address.
- Countries are de-duplicated; countries and checkout preferences load in parallel; providers are cached per
  country for the life of the widget.

## 0.1.1

- Relicensed under the MIT License.
- Package scope is now `@mainmoneyapp` (`@mainmoneyapp/js-*`).
- First release published to npm.
