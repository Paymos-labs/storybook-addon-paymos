# storybook-addon-paymos

Storybook addon for **[Paymos](https://paymos.io)** — preview custodial crypto checkout flows, switch invoice states and deposit networks live, simulate signed webhooks, and verify `X-Webhook-Signature` headers offline inside Storybook 8, 9, 10, and 11.

Built with **zero runtime dependencies**, strict TypeScript, Web Crypto (`crypto.subtle`) + Node `node:crypto` support, and framework-agnostic preview decoration for React, Vue, Angular, Web Components, HTML, Svelte, and Preact.

## About Paymos

[Paymos](https://paymos.io) is a **custodial** crypto payment processor supporting **5 settlement assets** into a unified per-asset double-entry merchant ledger:

| Asset Category | Assets | Supported Deposit Networks |
| --- | --- | --- |
| **Stablecoins (4)** | `USDT`, `USDC`, `USD1`, `DAI` | `USDT` (11), `USDC` (10), `USD1` (`ERC20`, `SOL`), `DAI` (`ERC20`) |
| **Gold-backed asset (1)** | `XAUT` | `ERC20` |

- **13 mainnet deposit networks:** `TRC20` (Tron), `ERC20` (Ethereum), `BEP20` (BSC), `POLYGON`, `ARBITRUM`, `OPTIMISM`, `BASE`, `TON`, `AVAX` (Avalanche), `SOL` (Solana), `NEAR`, `PLASMA`, `SUI`
- **11 mainnet withdrawal networks:** `TRC20`, `ERC20`, `BEP20`, `POLYGON`, `ARBITRUM`, `OPTIMISM`, `BASE`, `TON`, `AVAX`, `SOL`, `PLASMA` (`NEAR` and `SUI` are deposit-only)
- **Pricing:** `1.0%` standard incoming processing fee (floored per transfer; `0.3%` available on request for high-volume merchants) and `0%` Paymos withdrawal commission (a subsidised route network fee applies)

### Paymos Documentation

- Website: [paymos.io](https://paymos.io)
- API Overview: [paymos.io/docs/overview](https://paymos.io/docs/overview)
- Webhooks Specification: [paymos.io/docs/webhooks](https://paymos.io/docs/webhooks)
- Server SDKs: [paymos.io/docs/server-sdks](https://paymos.io/docs/server-sdks)
- Supported Currencies & Networks: [paymos.io/docs/supported-currencies](https://paymos.io/docs/supported-currencies)

## Installation

```bash
npm install --save-dev storybook-addon-paymos
```

Register the addon in `.storybook/main.ts` (or `.storybook/main.js`):

```ts
import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  stories: ["../src/**/*.stories.@(ts|tsx)"],
  addons: ["storybook-addon-paymos"],
};

export default config;
```

Storybook automatically loads the root ES5 CommonJS `preset.js`, registering both the **Paymos** Manager panel and the framework-agnostic `withPaymos` preview decorator.

## Features

### 1. Live Invoice State Switcher (`Invoice State` Tab)

Configure default Sandbox invoice parameters per story using `buildPaymosStoryParameters`, then switch states live in the **Paymos** Storybook panel:

- All **9 canonical Paymos invoice statuses**: `awaiting_client`, `awaiting_payment`, `confirming`, `underpaid_waiting`, `paid`, `paid_over`, `underpaid`, `expired`, `cancelled` (plus optional additive `paid_late_at` marker on `expired`/`underpaid` invoices)
- All **5 assets** (4 stablecoins: `USDT`, `USDC`, `USD1`, `DAI`, plus gold-backed `XAUT` in its own group)
- All **13 deposit networks** validated against Paymos's exact token-to-network acceptance matrix (with chain aliases such as `TRON` -> `TRC20` normalized automatically)
- Deterministic Sandbox deposit addresses, hosted checkout links (`https://pay.paymos.io/i/inv_...`), floored BigInt processing fee & `customerFeePercent` pass-through calculation (`expectedAmount`, `feeAmount`, `netAmount`), and RFC 9457 `ProblemDetails` mocks

```ts
import type { Meta, StoryObj } from "@storybook/react";
import { buildPaymosStoryParameters, usePaymosState } from "storybook-addon-paymos";
import { CheckoutCard } from "./CheckoutCard";

const meta: Meta<typeof CheckoutCard> = {
  title: "Checkout/PaymosCard",
  component: CheckoutCard,
};

export default meta;
type Story = StoryObj<typeof CheckoutCard>;

export const PaidTronInvoice: Story = {
  parameters: {
    paymos: buildPaymosStoryParameters({
      status: "paid",
      token: "USDT",
      network: "TRC20",
      amount: "125.00",
    }),
  },
  render: () => {
    const { invoice, webhookEvents } = usePaymosState();
    return <CheckoutCard invoice={invoice} events={webhookEvents} />;
  },
};
```

`usePaymosState()` subscribes reactively inside React 18/19 components via `useSyncExternalStore` (and falls back cleanly to a live snapshot outside React), while panel state changes, webhook simulations, and resets emit Storybook's `forceReRender` event so stories in Vue, Angular, Svelte, Web Components, HTML, Preact, and React update immediately. You can also use `getPaymosState()`, `subscribePaymosState(listener)`, or inspect `data-paymos-status`, `data-paymos-token`, `data-paymos-network`, `data-paymos-sandbox`, and `data-paymos-last-event` attributes synced onto `document.documentElement` (and returned DOM elements).

### 2. Offline Webhook Simulator (`Webhook Simulator` Tab)

Emit realistic, canonically signed Paymos v1 webhook events (`{ event_id, event_type, version: 1, occurred_at, data }`) for all **18 official Paymos webhook event types**:

- **Invoice (9):** `invoice.awaiting_payment`, `invoice.confirming`, `invoice.underpaid_waiting`, `invoice.paid`, `invoice.paid_over`, `invoice.underpaid`, `invoice.expired`, `invoice.cancelled`, `invoice.paid_late`
- **Withdrawal (6):** `withdrawal.created`, `withdrawal.processing`, `withdrawal.completed`, `withdrawal.failed`, `withdrawal.cancelled`, `withdrawal.completion_rewound`
- **Payment Channel Deposits (3):** `payment_channel.deposit.confirming`, `payment_channel.deposit.reorged`, `payment_channel.deposit.confirmed`

Signatures are computed offline via Web Crypto HMAC-SHA256 (`X-Webhook-Signature: t=<unix>,v1=<64-hex>[,v1=<64-hex>]`) using an ephemeral in-memory Sandbox test secret (or a local test secret you enter for the current session). Secrets are never written to `localStorage`/`sessionStorage`, never emitted to stories, and never interpolated into error messages.

### 3. Offline Webhook Verifier (`Offline Verifier` Tab & Programmatic API)

Paste any `X-Webhook-Signature` header, raw JSON body, and signing secret into the **Offline Verifier** tab (or call the helpers directly in unit/integration tests) to validate HMAC-SHA256 signatures completely offline:

```ts
import {
  createMockWebhookEvent,
  signWebhookHeader,
  verifyWebhookSignature,
  verifyWebhookSignatureSync,
} from "storybook-addon-paymos";

const event = createMockWebhookEvent("invoice.paid", {
  invoice: { token: "USDT", network: "TRC20", amount: "49.00" },
});
const rawBody = JSON.stringify(event);

// Async (Web Crypto — works in browsers and Node.js 20+)
const signed = await signWebhookHeader({
  secret: process.env.PAYMOS_TEST_WEBHOOK_SECRET!,
  rawBody,
  secondarySecret: process.env.PAYMOS_TEST_PREVIOUS_SECRET, // optional 24h dual-v1 rotation
});

const verdict = await verifyWebhookSignature({
  secret: process.env.PAYMOS_TEST_WEBHOOK_SECRET!,
  signatureHeader: signed.header,
  rawBody,
  toleranceSeconds: 300, // checks both stale past and future clock drift
});

// Synchronous helper (uses node:crypto timingSafeEqual in Node.js)
const syncVerdict = verifyWebhookSignatureSync({
  secret: process.env.PAYMOS_TEST_WEBHOOK_SECRET!,
  signatureHeader: signed.header,
  rawBody,
});
```

### Security Highlights

- **Constant-time verification:** Uses `node:crypto` `timingSafeEqual` in Node sync helpers and full-length XOR accumulation without early exit in Web Crypto browser verification, scanning all candidate `v1=` signatures without short-circuiting.
- **Strict fail-closed header parsing:** Enforces canonical `t=<unix>,v1=<64-hex>` syntax, rejects duplicate/float/negative/leading-zero timestamps, rejects invalid hex lengths, caps signature count and header length, and validates both past replay age and future clock skew.
- **Zero secret leakage:** Rejects empty secrets and bare `whsec_` prefix-only secrets, never persists secrets to browser storage, strips any stray secret properties on channel events, and redacts credentials in error messages.
- **Zero unsafe DOM sinks:** Preview attributes are updated strictly via `setAttribute` and panel views use zero-JSX `React.createElement` text nodes (no `innerHTML` or `dangerouslySetInnerHTML`).

## Exports

| Subpath | Purpose |
| --- | --- |
| `storybook-addon-paymos` | Constants, webhook signing/verification (async + sync), mock builders, `buildPaymosStoryParameters`, `withPaymos`, `usePaymosState`, `subscribePaymosState`, and panel controller |
| `storybook-addon-paymos/preset` | Storybook preset (`managerEntries`, `previewAnnotations`) |
| `storybook-addon-paymos/preview` | Framework-agnostic preview decorator (`withPaymos`, `decorators`) |
| `storybook-addon-paymos/manager` | Storybook Manager panel registration (`registerPaymosAddon`) |

## Development

```bash
npm ci
npm run check
npm run build
npm test
```

## License

MIT — Copyright (c) 2026 Paymos Labs (`support@paymos.io`).
