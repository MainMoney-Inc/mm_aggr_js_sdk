# Payment links

**Purpose.** Explain how payment links relate to the browser SDK. **The widget does not create, list or cancel payment
links.** The browser helpers below only send the customer to a link your server created and follow the outcome. A merchant backend creates a link with its backend SDK and the browser app uses the returned `url`.

**Prerequisites.** A backend SDK installed on your server and an API key with the `PAYMENT_LINK` scope. Nothing from this
package is needed to open a link.

## Who does what

| Step | Where | How |
| --- | --- | --- |
| Create the link | Your server | `client.payment_links.create(...)` (Python), `$client->paymentLinks->create(...)` (PHP), `client.paymentLinks.create(...)` (Node) |
| Return `url` to the browser | Your server route, **not** one of the checkout routes | Your own endpoint, e.g. `POST /payment-links` |
| Send the customer to `url` | Browser | Redirect, a link, a QR code, or an embed (see below) |
| Know it was paid | Your server | Poll `paymentLinks.get(id)` until `status` is `PAID`, and/or verify the webhook |

The SDK has no `paymentLinks` path in `MerchantPaths`, no method on `Checkout` and no component for links. A link is paid
on the hosted page the `url` points to, with the methods the link allows (`card`, `mobile_money`).

## 1. Create the link on your server

Python:

```python
link = client.payment_links.create(
    {
        "merchant_reference": "INV-1042",  # required, yours, unique, max 100
        "amount": "25.00",             # required, decimal string; fixed by you
        "currency": "USD",             # required
        "title": "Invoice 1042",
        "methods": ["card", "mobile_money"],
        "redirect_url": "https://shop.example/thanks",
    },
    idempotency_key="INV-1042",
)
return {"id": link["id"], "url": link["url"]}
```

PHP:

```php
$link = $client->paymentLinks->create([
    'merchant_reference' => 'INV-1042', 'amount' => '25.00', 'currency' => 'USD',
    'redirect_url' => 'https://shop.example/thanks',
], idempotencyKey: 'INV-1042');
return ['id' => $link['id'], 'url' => $link['url']];
```

Node:

```ts
const link = await client.paymentLinks.create({
  merchant_reference: "INV-1042", amount: "25.00", currency: "USD", redirect_url: "https://shop.example/thanks",
});
res.json({ id: link.id, url: link.url });
```

Fields, statuses (`ACTIVE`, `PAID`, `EXPIRED`, `CANCELLED`), expiry and cancellation are in each backend SDK's
`docs/payment-links.md`. Return only `id` and `url` (and maybe `status`) to the browser.

## 2. Use `url` in the browser

### Redirect (works everywhere)

```ts
const { url } = await (await fetch("/payment-links", { method: "POST", credentials: "include" })).json();
window.location.assign(url);
```

React / Vue / Angular do exactly the same inside a click handler; there is no wrapper component:

```tsx
<button onClick={async () => {
  const { url } = await (await fetch("/payment-links", { method: "POST" })).json();
  window.location.assign(url);
}}>Pay</button>
```

Set `redirect_url` on the link so the customer returns to your app after paying. Then show the order state **from your
server** (the redirect alone does not prove payment).

### Embed (iframe)

Whether the hosted page can be framed depends on the framing headers of the hosted payment page, which are not part of
the contract this SDK implements; the documentation here cannot confirm it. If you try an `<iframe src={url}>`, test it
in your environment and keep the redirect as a fallback. The widget itself offers no embed helper for links.

### Share

`url` is safe to share publicly (email, chat, QR code). Never share the API credentials.

## 3. Learning the outcome without blocking the customer

`startPaymentLink` and `awaitPaymentLink` (package `@mainmoneyapp/js-checkout`) follow the payment through **your**
backend; the browser never calls MainMoney.

```ts
import { startPaymentLink, awaitPaymentLink, resumePaymentLinks } from "@mainmoneyapp/js-checkout";

// 1. On "Pay": your route creates or fetches the link and answers { url }, the SDK redirects.
await startPaymentLink({
  linkUrl: "/payment-link",
  body: { order: 42 },
  pending: { reference: "ORD-42", pollUrl: "/payment-status" }, // lets the outcome be followed after the redirect
});

// 2. On your redirect_url page: wait briefly, then move on. Polling continues in the background.
const wait = awaitPaymentLink({
  pollUrl: "/payment-status",           // called with ?reference=ORD-42&operation=payment_link
  reference: "ORD-42",
  maxWaitMs: 15_000,                    // never block the customer longer than this
  onSettled: (status) => showResult(status),          // final status, now or later
  onContinue: () => location.assign("/thanks?pending=1"), // not final yet: send the customer on
});

// 3. On every page of your site: keep following payments the customer left behind.
resumePaymentLinks({ onSettled: (reference, status) => notify(reference, status) });
```

Your status route maps `reference` to the payment (`payment_link.merchant_reference` in the webhook, or the payment's
own `merchant_reference` when you opened it with a session) and answers `{ status }`. Treat the verified webhook as the
source of truth; the browser status is for the customer's screen.

### API type with card: a generic link and a dynamic amount

For an "API type" checkout that adds **pay with card**, do not create a link per cart. Your backend keeps one reusable
free-amount card link and opens each payment on it with the amount of that order:

```ts
// POST /payment-link on your server
const generic = await client.paymentLinks.getOrCreate({
  merchant_reference: "CARD-GENERIC", amount_mode: "free", currency: "USD",
  methods: ["card"], single_use: false,
});
const session = await client.paymentLinks.createSession(generic.id, {
  amount: order.total,                 // fixed for this payer, chosen at payment time
  merchant_reference: order.reference, // this payment's own reference
  title: `Order ${order.number}`,
});
res.json({ url: session.url });
```

The browser then calls `startPaymentLink({ linkUrl: "/payment-link" })` exactly as above.

## Returning the customer to your site (`redirect_url`)

Set `redirect_url` (public `https` URL, max 500 characters) and the hosted page offers a way back to your site in every outcome:

- **Paid:** the page returns the customer automatically after a few seconds.
- **Still pending after a long wait, or failed:** the page shows a **Return to merchant** button next to *Check again* / *Try again* (never automatic).

The page appends `status` (`success`, `pending` or `failed`), `reference` (the payment reference) and `attempt_id` to your URL; parameters already in it are kept.

> **Never trust the status in the redirect.** The query string is informational only: the customer controls the browser and can edit or replay it, and may come back while the payment is still pending. Never mark an order as paid, ship or grant access because of `?status=success`. Always re-fetch the status from the MainMoney API with your API key, or wait for the signed webhook, then update your order.

**Allowed redirect hosts.** The merchant can restrict the hosts a link may redirect to in the portal (*SDK preferences > Allowed redirect hosts*: `shop.example.com`, or `*.example.com`; https only; empty = any public https host). A `redirect_url` on another host is refused with HTTP 400 ("Redirect URL host is not in the merchant's allowed redirect hosts."). The current list is returned as `payment_link_redirect_hosts` by the checkout preferences call.

The browser SDK never calls MainMoney: `awaitPaymentLink` asks **your** backend, which must re-fetch the status from the MainMoney API (or use the webhook it already received). On your `redirect_url` page, treat `status` and `reference` in the address as hints to know which order to look up, never as proof.

## Links, the widget, and when to choose which

| You want | Use |
| --- | --- |
| Mobile money checkout inside your page, with provider match and fee box | The widget (`operation: "deposit"`) |
| Card payments | A payment link, or the card option of an API-type checkout through a generic reusable link (above) |
| A shareable pay-later URL (email, QR) | A payment link |

For sellers on MainMoney Rails see [platform-sellers.md](platform-sellers.md).

## Error cases

| Symptom | Cause |
| --- | --- |
| 403 creating a link | Key lacks `PAYMENT_LINK` scope, or the seller is unknown/inactive |
| 400 | Invalid fields (missing `merchant_reference`, `amount`, `currency`) |
| 409 | A `merchant_reference` already used by a link or a deposit, or cancelling an already paid link |
| iframe stays blank | The hosted page refuses framing: redirect instead |
