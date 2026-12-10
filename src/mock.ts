import {
  getPaymosAssetCategory,
  getSupportedNetworksForToken,
  isPaymosInvoiceStatus,
  isPaymosWebhookEvent,
  isPaymosWithdrawalNetwork,
  isSupportedTokenNetworkPair,
  isTerminalInvoiceStatus,
  normalizePaymosNetwork,
  normalizePaymosToken,
  PAYMOS_CHECKOUT_BASE_URL,
  PAYMOS_NETWORK_METADATA,
  PAYMOS_PROBLEM_TYPE_BASE,
  PAYMOS_STANDARD_PROCESSING_FEE_RATE,
  type PaymosAssetCategory,
  type PaymosInvoiceStatus,
  type PaymosNetwork,
  type PaymosNetworkInput,
  type PaymosToken,
  type PaymosWebhookEventType,
  type PaymosWithdrawalStatus,
} from "./constants.js";

const POSITIVE_DECIMAL_RE = /^(?:0|[1-9]\d{0,17})(?:\.\d{1,18})?$/;
const SAFE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_CURRENCY_RE = /^[A-Z0-9]{2,10}$/;
const DEFAULT_CREATED_AT = 1_760_000_000;
const DEFAULT_INVOICE_TTL_SECONDS = 3_600;

/** Canonical Paymos RFC 9457 ProblemDetails shape. */
export interface PaymosProblemErrorItem {
  readonly code: string;
  readonly field?: string | null;
  readonly message: string;
}

export interface PaymosProblemDetails {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail: string;
  readonly code: string;
  readonly field?: string | null;
  readonly errors?: readonly PaymosProblemErrorItem[];
  readonly trace_id?: string;
}

export interface PaymosInvoicePaymentWire {
  readonly currency: PaymosToken;
  readonly network: PaymosNetwork;
  readonly chain_id: number;
  readonly expected: string;
  readonly address?: string;
  readonly paid: string;
  readonly remaining: string;
  readonly fee: string;
  readonly net: string;
}

export interface PaymosInvoiceOrderWire {
  readonly external_id: string;
  readonly amount: string;
  readonly currency: string;
  readonly network?: PaymosNetwork;
}

/** Canonical Paymos Merchant API v1 invoice payload shape. */
export interface PaymosInvoiceWire {
  readonly invoice_id: string;
  readonly project_id: string;
  readonly status: PaymosInvoiceStatus;
  readonly is_final: boolean;
  readonly is_test: true;
  readonly payment_url: string;
  readonly order: PaymosInvoiceOrderWire;
  readonly payment?: PaymosInvoicePaymentWire;
  readonly created_at: number;
  readonly updated_at: number;
  readonly expires_at: number;
  readonly completed_at?: number;
  /** Additive late-payment Unix timestamp (omitted when absent, matching Paymos API WhenWritingNull). */
  readonly paid_late_at?: number;
}

export interface PaymosMockInvoice {
  readonly id: string;
  readonly invoice_id: string;
  readonly project_id: string;
  readonly external_order_id: string;
  readonly status: PaymosInvoiceStatus;
  readonly is_final: boolean;
  readonly is_test: true;
  readonly isSandbox: true;
  /** Base merchant order amount before optional payer fee pass-through. */
  readonly amount: string;
  /** Amount the payer must send (`ceil(amount * (1 + feeRate * customerFeePercent / 100))`). */
  readonly expectedAmount: string;
  readonly currency: string;
  readonly token: PaymosToken;
  readonly assetCategory: PaymosAssetCategory;
  readonly network: PaymosNetwork;
  readonly depositAddress: string;
  readonly checkoutUrl: string;
  readonly payment_url: string;
  /** Standard Paymos incoming processing fee rate ("0.01" = 1.0%, floored per transfer). */
  readonly feeRate: string;
  readonly feeAmount: string;
  readonly netAmount: string;
  readonly paidAmount: string;
  readonly remainingAmount: string;
  readonly customerFeePercent: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly expiresAt: number;
  readonly completedAt?: number;
  readonly paidLateAt?: number;
  readonly wire: PaymosInvoiceWire;
}

export interface CreateMockInvoiceOverrides {
  id?: string;
  projectId?: string;
  externalOrderId?: string;
  status?: PaymosInvoiceStatus;
  amount?: string;
  /** Display / pricing currency (defaults to `token`; may be a fiat code like `"USD"` or `"EUR"`). */
  currency?: string;
  token?: PaymosToken;
  network?: PaymosNetworkInput;
  depositAddress?: string;
  checkoutBaseUrl?: string;
  /** Processing fee rate as a decimal fraction (defaults to `"0.01"` = 1.0%; e.g. `"0.003"` for 0.3%). */
  feeRate?: string;
  /** Portion of the processing fee passed to the payer (`0..100`, default `0`). */
  customerFeePercent?: number;
  paidAmount?: string;
  createdAt?: number;
  expiresAt?: number;
  completedAt?: number;
  /** Marks a terminal `expired` or `underpaid` invoice as paid late (sets `paid_late_at`). */
  paidLate?: boolean;
  paidLateAt?: number;
}

export interface PaymosMockWebhookEvent<TData = Record<string, unknown>> {
  readonly event_id: string;
  readonly event_type: PaymosWebhookEventType;
  readonly version: 1;
  readonly occurred_at: number;
  readonly data: TData;
}

export interface CreateMockWebhookEventOptions {
  eventId?: string;
  occurredAt?: number;
  invoice?: CreateMockInvoiceOverrides;
  withdrawalId?: string;
  channelId?: string;
  depositId?: string;
}

export interface PaymosStoryConfig {
  status?: PaymosInvoiceStatus;
  token?: PaymosToken;
  network?: PaymosNetworkInput;
  amount?: string;
  currency?: string;
  feeRate?: string;
  customerFeePercent?: number;
  paidLate?: boolean;
  invoiceId?: string;
  projectId?: string;
  externalOrderId?: string;
  problem?: PaymosProblemDetails | null;
  /** Whether preview decorator sets `data-paymos-*` attributes on `documentElement`. Default: `true`. */
  autoMountAttribute?: boolean;
  /** Whether preview decorator publishes read-only snapshot on `window.__PAYMOS_STORYBOOK_STATE__`. Default: `true`. */
  exposeGlobalState?: boolean;
}

export interface PaymosStoryParameters {
  readonly status: PaymosInvoiceStatus;
  readonly token: PaymosToken;
  readonly network: PaymosNetwork;
  readonly amount: string;
  readonly currency: string;
  readonly feeRate: string;
  readonly customerFeePercent: number;
  readonly paidLate: boolean;
  readonly invoiceId?: string;
  readonly projectId?: string;
  readonly externalOrderId?: string;
  readonly problem: PaymosProblemDetails | null;
  readonly autoMountAttribute: boolean;
  readonly exposeGlobalState: boolean;
}

const HTTP_STATUS_TITLES: Readonly<Record<number, string>> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  410: "Gone",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
};

/**
 * Validates a strictly positive finite decimal string (e.g. `"49.00"`, `"0.005"`).
 */
export function isValidPositiveDecimal(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!POSITIVE_DECIMAL_RE.test(trimmed)) return false;
  if (!/[1-9]/.test(trimmed)) return false;
  return Number.isFinite(Number(trimmed));
}

/**
 * Validates a non-negative finite decimal string (e.g. `"0"`, `"0.01"`, `"0.003"`).
 */
export function isValidNonNegativeDecimal(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!POSITIVE_DECIMAL_RE.test(trimmed)) return false;
  return Number.isFinite(Number(trimmed));
}

interface ParsedDecimal {
  readonly scaled: bigint;
  readonly scale: number;
}

function parseDecimal(value: string): ParsedDecimal {
  const trimmed = value.trim();
  const dot = trimmed.indexOf(".");
  if (dot === -1) {
    return { scaled: BigInt(trimmed), scale: 0 };
  }
  const intPart = trimmed.slice(0, dot);
  const fracPart = trimmed.slice(dot + 1);
  return { scaled: BigInt(`${intPart}${fracPart}`), scale: fracPart.length };
}

function formatScaled(scaled: bigint, scale: number): string {
  if (scale === 0) {
    return scaled.toString();
  }
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const raw = abs.toString().padStart(scale + 1, "0");
  const intPart = raw.slice(0, raw.length - scale);
  const fracPart = raw.slice(raw.length - scale);
  return `${negative ? "-" : ""}${intPart}.${fracPart}`;
}

function pow10(exp: number): bigint {
  return 10n ** BigInt(exp);
}

/**
 * Rescales a parsed decimal to `targetScale` (must be >= `parsed.scale`) without losing precision.
 */
function alignUp(parsed: ParsedDecimal, targetScale: number): bigint {
  return parsed.scaled * pow10(targetScale - parsed.scale);
}

function formatToMinScale(value: string, minScale: number): string {
  const parsed = parseDecimal(value);
  const scale = Math.max(parsed.scale, minScale);
  return formatScaled(alignUp(parsed, scale), scale);
}

/**
 * Mirrors Paymos `FeeCalculator.CalculateExpectedAmount`:
 * `expected = ceil(baseAmount * (1 + feeRate * (customerFeePercent / 100)))` at invoice precision.
 */
function calculateExpectedAmount(
  baseAmountStr: string,
  feeRateStr: string,
  customerFeePercent: number,
  token: PaymosToken,
): string {
  const a = parseDecimal(baseAmountStr);
  const baseMinScale = Math.max(2, a.scale);
  if (customerFeePercent === 0) {
    return formatScaled(alignUp(a, baseMinScale), baseMinScale);
  }

  const f = parseDecimal(feeRateStr);
  if (f.scaled === 0n) {
    return formatScaled(alignUp(a, baseMinScale), baseMinScale);
  }

  // Match Paymos FeeCalculator.InvoicePrecision: 2 for stablecoins, 6 for XAUT (or caller's finer scale).
  const expectedScale = Math.max(a.scale, token === "XAUT" ? 6 : 2);
  const p = BigInt(customerFeePercent);
  const rateFactor = 100n * pow10(f.scale) + f.scaled * p;
  const numerator = a.scaled * rateFactor * pow10(expectedScale);
  const denominator = pow10(a.scale) * 100n * pow10(f.scale);
  // Ceiling integer division for positive numerator/denominator.
  const ceiled = (numerator + denominator - 1n) / denominator;
  return formatScaled(ceiled, expectedScale);
}

/**
 * Mirrors Paymos `FeeCalculator.CalculateFee`:
 * `rawFee = (receivedAmount / (1 + feeRate * customerFeePercent / 100)) * feeRate`, floored downward
 * to `outputScale` so Paymos never collects more than the declared rate.
 */
function calculateFlooredFee(
  receivedStr: string,
  rateStr: string,
  customerFeePercent: number,
  outputScale: number,
): string {
  const ra = parseDecimal(receivedStr);
  if (ra.scaled === 0n) {
    return formatScaled(0n, outputScale);
  }
  const f = parseDecimal(rateStr);
  if (f.scaled === 0n) {
    return formatScaled(0n, outputScale);
  }
  const p = BigInt(customerFeePercent);
  const numerator = ra.scaled * f.scaled * 100n * pow10(outputScale);
  const denominator = pow10(ra.scale) * (100n * pow10(f.scale) + f.scaled * p);
  let floored = numerator / denominator;
  const maxFee = alignUp(ra, outputScale);
  if (floored > maxFee) {
    floored = maxFee;
  }
  return formatScaled(floored, outputScale);
}

/**
 * Exact non-truncating BigInt decimal subtraction clamped at 0 (`max(0, left - right)`).
 * Preserves the full precision `Math.max(left.scale, right.scale, minScale)`.
 */
function subtractDecimalsClamped(leftStr: string, rightStr: string, minScale = 2): string {
  const l = parseDecimal(leftStr);
  const r = parseDecimal(rightStr);
  const scale = Math.max(l.scale, r.scale, minScale);
  const diff = alignUp(l, scale) - alignUp(r, scale);
  return formatScaled(diff < 0n ? 0n : diff, scale);
}

function addDecimalsExact(leftStr: string, rightStr: string, minScale = 2): string {
  const l = parseDecimal(leftStr);
  const r = parseDecimal(rightStr);
  const scale = Math.max(l.scale, r.scale, minScale);
  return formatScaled(alignUp(l, scale) + alignUp(r, scale), scale);
}

function scaleDecimalFraction(
  amountStr: string,
  numerator: bigint,
  denominator: bigint,
  minScale = 2,
): string {
  const a = parseDecimal(amountStr);
  const scale = Math.max(a.scale, minScale);
  const scaled = (alignUp(a, scale) * numerator) / denominator;
  return formatScaled(scaled, scale);
}

function feeRateToPercentString(feeRate: string): string {
  const parsed = parseDecimal(feeRate);
  if (parsed.scale <= 2) {
    const shifted = parsed.scaled * pow10(2 - parsed.scale);
    return shifted.toString();
  }
  const raw = formatScaled(parsed.scaled, parsed.scale - 2);
  return raw.replace(/\.?0+$/, "");
}

function deterministicHashHex(seed: string, length: number): string {
  let out = "";
  let state = 0x811c9dc5;
  for (let round = 0; out.length < length; round += 1) {
    for (let i = 0; i < seed.length; i += 1) {
      state ^= seed.charCodeAt(i) + round;
      state = Math.imul(state, 0x01000193) >>> 0;
    }
    state ^= state >>> 16;
    state = Math.imul(state, 0x85ebca6b) >>> 0;
    state = (state ^ (state >>> 13)) >>> 0;
    out += state.toString(16).padStart(8, "0");
  }
  return out.slice(0, length);
}

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function deterministicBase58(seed: string, length: number): string {
  const hex = deterministicHashHex(seed, length * 2);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    out += BASE58_ALPHABET[byte % BASE58_ALPHABET.length]!;
  }
  return out;
}

/**
 * Generates a clearly synthetic, deterministic Sandbox deposit address matching the target network's format.
 */
export function buildDeterministicDepositAddress(
  network: PaymosNetworkInput,
  seed: string,
): string {
  const normalized = normalizePaymosNetwork(network);
  if (normalized === null) {
    throw new TypeError(`Unsupported Paymos network "${String(network)}".`);
  }
  const meta = PAYMOS_NETWORK_METADATA[normalized];
  const fullSeed = `${normalized}:${seed}`;
  switch (meta.addressFamily) {
    case "tron":
      return `T${deterministicBase58(fullSeed, 33)}`;
    case "evm":
      return `0x${deterministicHashHex(fullSeed, 40)}`;
    case "solana":
      return deterministicBase58(fullSeed, 44);
    case "ton":
      return `0:${deterministicHashHex(fullSeed, 64)}`;
    case "near":
      return `sandbox-${deterministicHashHex(fullSeed, 12)}.near`;
    case "sui":
      return `0x${deterministicHashHex(fullSeed, 64)}`;
  }
}

function buildDeterministicTxHash(network: PaymosNetwork, seed: string): string {
  const meta = PAYMOS_NETWORK_METADATA[network];
  const fullSeed = `tx:${network}:${seed}`;
  switch (meta.addressFamily) {
    case "evm":
      return `0x${deterministicHashHex(fullSeed, 64)}`;
    case "tron":
    case "ton":
      return deterministicHashHex(fullSeed, 64);
    case "solana":
      return deterministicBase58(fullSeed, 88);
    case "near":
    case "sui":
      return deterministicBase58(fullSeed, 44);
  }
}

function assertSafeIdentifier(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || !SAFE_ID_RE.test(value)) {
    throw new TypeError(`${fieldName} must match /^[A-Za-z0-9._-]{1,128}$/.`);
  }
  return value;
}

function validateCheckoutBaseUrl(rawUrl: string): string {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "" || /[\s\u0000-\u001f\u007f]/.test(rawUrl)) {
    throw new TypeError("checkoutBaseUrl must be a valid HTTPS origin URL.");
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new TypeError("checkoutBaseUrl must be a valid HTTPS origin URL.");
  }
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") {
    throw new TypeError("checkoutBaseUrl must use https:// without embedded credentials.");
  }
  return parsed.origin;
}

function resolveDefaultPaidAmount(
  status: PaymosInvoiceStatus,
  expectedAmount: string,
  scale: number,
): string {
  switch (status) {
    case "paid":
    case "confirming":
      return formatToMinScale(expectedAmount, scale);
    case "paid_over":
      return addDecimalsExact(
        expectedAmount,
        scaleDecimalFraction(expectedAmount, 1n, 10n, scale),
        scale,
      );
    case "underpaid":
    case "underpaid_waiting":
      return scaleDecimalFraction(expectedAmount, 1n, 2n, scale);
    case "awaiting_client":
    case "awaiting_payment":
    case "expired":
    case "cancelled":
      return formatScaled(0n, scale);
  }
}

/**
 * Deterministic Sandbox Paymos invoice builder for Storybook stories and offline UI testing.
 * Strictly validates asset, network, token-network acceptance matrix, status, and decimal amounts,
 * and mirrors Paymos `FeeCalculator` semantics (`customerFeePercent`, floored fees, zero fee on unpaid).
 */
export function createMockInvoice(overrides: CreateMockInvoiceOverrides = {}): PaymosMockInvoice {
  if (overrides === null || typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new TypeError("createMockInvoice overrides must be an object.");
  }

  const tokenInput = overrides.token ?? "USDT";
  const token = normalizePaymosToken(tokenInput);
  if (token === null) {
    throw new TypeError(
      `Unsupported Paymos token "${String(tokenInput)}". Supported assets: USDT, USDC, USD1, DAI and XAUT (gold-backed asset).`,
    );
  }

  const supportedNetworks = getSupportedNetworksForToken(token);
  let network: PaymosNetwork;
  if (overrides.network === undefined) {
    network = supportedNetworks[0]!;
  } else {
    const normalizedNetwork = normalizePaymosNetwork(overrides.network);
    if (normalizedNetwork === null) {
      throw new TypeError(`Unsupported Paymos network "${String(overrides.network)}".`);
    }
    if (!isSupportedTokenNetworkPair(token, normalizedNetwork)) {
      throw new TypeError(
        `Token ${token} is not accepted on network ${normalizedNetwork}. Supported networks for ${token}: ${supportedNetworks.join(", ")}.`,
      );
    }
    network = normalizedNetwork;
  }

  const status = overrides.status ?? "awaiting_payment";
  if (!isPaymosInvoiceStatus(status)) {
    throw new TypeError(`Unsupported Paymos invoice status "${String(status)}".`);
  }

  const rawAmount = overrides.amount ?? "49.00";
  if (!isValidPositiveDecimal(rawAmount)) {
    throw new TypeError("Invoice amount must be a finite strictly positive decimal string.");
  }
  const amount = rawAmount.trim();

  const rawCurrency = (overrides.currency ?? token).trim().toUpperCase();
  if (!SAFE_CURRENCY_RE.test(rawCurrency)) {
    throw new TypeError("Invoice currency must be a 2-10 character uppercase currency code.");
  }

  const rawFeeRate = overrides.feeRate ?? PAYMOS_STANDARD_PROCESSING_FEE_RATE;
  if (!isValidNonNegativeDecimal(rawFeeRate) || Number(rawFeeRate) > 1) {
    throw new TypeError("feeRate must be a decimal string between 0 and 1 (e.g. '0.01' for 1.0%).");
  }
  const feeRate = rawFeeRate.trim();

  const customerFeePercent = overrides.customerFeePercent ?? 0;
  if (
    typeof customerFeePercent !== "number" ||
    !Number.isSafeInteger(customerFeePercent) ||
    customerFeePercent < 0 ||
    customerFeePercent > 100
  ) {
    throw new TypeError("customerFeePercent must be an integer between 0 and 100.");
  }

  const createdAt = overrides.createdAt ?? DEFAULT_CREATED_AT;
  if (typeof createdAt !== "number" || !Number.isSafeInteger(createdAt) || createdAt < 0) {
    throw new TypeError("createdAt must be a non-negative integer Unix timestamp.");
  }

  const expiresAt = overrides.expiresAt ?? createdAt + DEFAULT_INVOICE_TTL_SECONDS;
  if (typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt < createdAt) {
    throw new TypeError("expiresAt must be an integer Unix timestamp >= createdAt.");
  }

  const id =
    overrides.id !== undefined
      ? assertSafeIdentifier(overrides.id, "id")
      : `inv_sbx_${deterministicHashHex(`${token}:${network}:${amount}:${status}:${customerFeePercent}:${createdAt}`, 16)}`;

  const projectId =
    overrides.projectId !== undefined
      ? assertSafeIdentifier(overrides.projectId, "projectId")
      : "prj_sandbox_demo";

  const externalOrderId =
    overrides.externalOrderId !== undefined
      ? assertSafeIdentifier(overrides.externalOrderId, "externalOrderId")
      : `order_${deterministicHashHex(id, 10)}`;

  const checkoutOrigin =
    overrides.checkoutBaseUrl !== undefined
      ? validateCheckoutBaseUrl(overrides.checkoutBaseUrl)
      : PAYMOS_CHECKOUT_BASE_URL;
  const checkoutUrl = `${checkoutOrigin}/i/${id}`;

  const depositAddress =
    overrides.depositAddress !== undefined
      ? overrides.depositAddress.trim()
      : buildDeterministicDepositAddress(network, id);
  if (depositAddress === "" || /[\u0000-\u001f\u007f\s]/.test(depositAddress)) {
    throw new TypeError(
      "depositAddress must be a non-empty string without whitespace or control characters.",
    );
  }

  const expectedAmount = calculateExpectedAmount(amount, feeRate, customerFeePercent, token);
  const expectedScale = Math.max(2, parseDecimal(expectedAmount).scale);

  let paidAmount: string;
  if (overrides.paidAmount !== undefined) {
    if (!isValidNonNegativeDecimal(overrides.paidAmount)) {
      throw new TypeError("paidAmount must be a non-negative decimal string.");
    }
    paidAmount = overrides.paidAmount.trim();
  } else {
    paidAmount = resolveDefaultPaidAmount(status, expectedAmount, expectedScale);
  }

  const paidScale = Math.max(expectedScale, parseDecimal(paidAmount).scale);
  const remainingAmount = subtractDecimalsClamped(expectedAmount, paidAmount, expectedScale);

  // Per Paymos FeeCalculator & product-facts §3.1 / §3.4:
  // - No fee on unpaid/expired/cancelled invoices with zero received amount.
  // - Fees are calculated per received transfer on actual paidAmount and floored downward.
  const feeAmount = calculateFlooredFee(paidAmount, feeRate, customerFeePercent, paidScale);
  const netAmount = subtractDecimalsClamped(paidAmount, feeAmount, paidScale);

  const isFinal = isTerminalInvoiceStatus(status);
  let completedAt = overrides.completedAt;
  if (completedAt !== undefined) {
    if (typeof completedAt !== "number" || !Number.isSafeInteger(completedAt) || completedAt < createdAt) {
      throw new TypeError("completedAt must be an integer Unix timestamp >= createdAt.");
    }
  } else if (status === "paid" || status === "paid_over") {
    completedAt = createdAt + 45;
  }

  let paidLateAt = overrides.paidLateAt;
  if (overrides.paidLate === true && paidLateAt === undefined) {
    if (status !== "expired" && status !== "underpaid") {
      throw new TypeError(
        "paidLate can only be set on terminal 'expired' or 'underpaid' invoices (matches Paymos invoice.paid_late contract).",
      );
    }
    paidLateAt = expiresAt + 120;
  }
  if (paidLateAt !== undefined) {
    if (typeof paidLateAt !== "number" || !Number.isSafeInteger(paidLateAt) || paidLateAt < createdAt) {
      throw new TypeError("paidLateAt must be an integer Unix timestamp >= createdAt.");
    }
    if (status !== "expired" && status !== "underpaid") {
      throw new TypeError(
        "paidLateAt can only be set on terminal 'expired' or 'underpaid' invoices.",
      );
    }
  }

  const updatedAt = paidLateAt ?? completedAt ?? createdAt + 15;
  const networkMeta = PAYMOS_NETWORK_METADATA[network];
  const isFiatPriced = normalizePaymosToken(rawCurrency) === null;

  const orderWire: PaymosInvoiceOrderWire = isFiatPriced
    ? {
        external_id: externalOrderId,
        amount,
        currency: rawCurrency,
      }
    : {
        external_id: externalOrderId,
        amount,
        currency: rawCurrency,
        network,
      };

  const paymentWire: PaymosInvoicePaymentWire | undefined =
    status === "awaiting_client"
      ? undefined
      : {
          currency: token,
          network,
          chain_id: networkMeta.chainId,
          expected: expectedAmount,
          address: depositAddress,
          paid: paidAmount,
          remaining: remainingAmount,
          fee: feeAmount,
          net: netAmount,
        };

  const wire: PaymosInvoiceWire = {
    invoice_id: id,
    project_id: projectId,
    status,
    is_final: isFinal,
    is_test: true,
    payment_url: checkoutUrl,
    order: orderWire,
    ...(paymentWire !== undefined ? { payment: paymentWire } : {}),
    created_at: createdAt,
    updated_at: updatedAt,
    expires_at: expiresAt,
    ...(completedAt !== undefined ? { completed_at: completedAt } : {}),
    ...(paidLateAt !== undefined ? { paid_late_at: paidLateAt } : {}),
  };

  return {
    id,
    invoice_id: id,
    project_id: projectId,
    external_order_id: externalOrderId,
    status,
    is_final: isFinal,
    is_test: true,
    isSandbox: true,
    amount,
    expectedAmount,
    currency: rawCurrency,
    token,
    assetCategory: getPaymosAssetCategory(token),
    network,
    depositAddress,
    checkoutUrl,
    payment_url: checkoutUrl,
    feeRate,
    feeAmount,
    netAmount,
    paidAmount,
    remainingAmount,
    customerFeePercent,
    createdAt,
    updatedAt,
    expiresAt,
    ...(completedAt !== undefined ? { completedAt } : {}),
    ...(paidLateAt !== undefined ? { paidLateAt } : {}),
    wire,
  };
}

function statusForInvoiceEvent(
  eventType: PaymosWebhookEventType,
  requestedStatus?: PaymosInvoiceStatus,
): PaymosInvoiceStatus {
  switch (eventType) {
    case "invoice.awaiting_payment":
      return "awaiting_payment";
    case "invoice.confirming":
      return "confirming";
    case "invoice.underpaid_waiting":
      return "underpaid_waiting";
    case "invoice.paid":
      return "paid";
    case "invoice.paid_over":
      return "paid_over";
    case "invoice.underpaid":
      return "underpaid";
    case "invoice.expired":
      return "expired";
    case "invoice.cancelled":
      return "cancelled";
    case "invoice.paid_late":
      return requestedStatus === "underpaid" ? "underpaid" : "expired";
    default:
      return requestedStatus ?? "paid";
  }
}

function statusForWithdrawalEvent(eventType: PaymosWebhookEventType): PaymosWithdrawalStatus {
  switch (eventType) {
    case "withdrawal.created":
      return "created";
    case "withdrawal.processing":
      return "signed";
    case "withdrawal.completed":
      return "completed";
    case "withdrawal.failed":
      return "failed";
    case "withdrawal.cancelled":
      return "cancelled";
    case "withdrawal.completion_rewound":
      return "signed";
    default:
      return "completed";
  }
}

/**
 * Builds a canonical Paymos v1 webhook event envelope (`event_id`, `event_type`, `version: 1`, `occurred_at`, `data`)
 * for any of the 18 official Paymos webhook event types.
 */
export function createMockWebhookEvent(
  eventType: PaymosWebhookEventType,
  options: CreateMockWebhookEventOptions = {},
): PaymosMockWebhookEvent {
  if (!isPaymosWebhookEvent(eventType)) {
    throw new TypeError(`Unsupported Paymos webhook event type "${String(eventType)}".`);
  }

  const occurredAt = options.occurredAt ?? DEFAULT_CREATED_AT + 60;
  if (typeof occurredAt !== "number" || !Number.isSafeInteger(occurredAt) || occurredAt < 0) {
    throw new TypeError("occurredAt must be a non-negative integer Unix timestamp.");
  }

  const eventId =
    options.eventId !== undefined
      ? assertSafeIdentifier(options.eventId, "eventId")
      : `evt_sbx_${deterministicHashHex(`${eventType}:${occurredAt}:${options.invoice?.id ?? ""}`, 16)}`;

  if (eventType.startsWith("invoice.")) {
    const invoiceOverrides: CreateMockInvoiceOverrides = {
      ...options.invoice,
      status: statusForInvoiceEvent(eventType, options.invoice?.status),
      ...(eventType === "invoice.paid_late"
        ? { paidLate: true, paidLateAt: options.invoice?.paidLateAt ?? occurredAt }
        : {}),
    };
    const invoice = createMockInvoice(invoiceOverrides);
    return {
      event_id: eventId,
      event_type: eventType,
      version: 1,
      occurred_at: occurredAt,
      data: invoice.wire as unknown as Record<string, unknown>,
    };
  }

  if (eventType.startsWith("withdrawal.")) {
    const invoice = createMockInvoice(options.invoice);
    if (!isPaymosWithdrawalNetwork(invoice.network)) {
      throw new TypeError(
        `Network ${invoice.network} is deposit-only and cannot be used for withdrawal webhook events (NEAR and SUI do not support withdrawals).`,
      );
    }
    const withdrawalId =
      options.withdrawalId !== undefined
        ? assertSafeIdentifier(options.withdrawalId, "withdrawalId")
        : `wdr_sbx_${deterministicHashHex(`${eventId}:${invoice.network}`, 14)}`;
    const withdrawalStatus = statusForWithdrawalEvent(eventType);
    const isFinal =
      withdrawalStatus === "completed" ||
      withdrawalStatus === "failed" ||
      withdrawalStatus === "cancelled";

    return {
      event_id: eventId,
      event_type: eventType,
      version: 1,
      occurred_at: occurredAt,
      data: {
        withdrawal_id: withdrawalId,
        external_order_id: invoice.external_order_id,
        status: withdrawalStatus,
        is_final: isFinal,
        is_test: true,
        network: invoice.network,
        currency: invoice.token,
        amount: formatToMinScale(invoice.amount, 2),
        destination_address: invoice.depositAddress,
        created_at: invoice.createdAt,
        ...(withdrawalStatus === "completed" ? { completed_at: occurredAt } : {}),
        ...(withdrawalStatus === "failed" ? { failed_at: occurredAt } : {}),
        ...(withdrawalStatus === "cancelled" ? { cancelled_at: occurredAt } : {}),
      },
    };
  }

  // Payment channel deposit event (matches Paymos Merchant API PaymentChannelDeposit wire contract)
  const invoice = createMockInvoice(options.invoice);
  const networkMeta = PAYMOS_NETWORK_METADATA[invoice.network];
  const paymentChannelId =
    options.channelId !== undefined
      ? assertSafeIdentifier(options.channelId, "channelId")
      : `pc_sbx_${deterministicHashHex(invoice.project_id, 12)}`;
  const depositId =
    options.depositId !== undefined
      ? assertSafeIdentifier(options.depositId, "depositId")
      : `pcd_sbx_${deterministicHashHex(`${eventId}:${paymentChannelId}`, 14)}`;
  const transferId = `trf_sbx_${deterministicHashHex(`${depositId}:${invoice.network}`, 14)}`;
  const depositStatus =
    eventType === "payment_channel.deposit.confirmed"
      ? "confirmed"
      : eventType === "payment_channel.deposit.reorged"
        ? "reorged"
        : "confirming";

  const gross = formatToMinScale(invoice.amount, 2);
  const grossScale = Math.max(2, parseDecimal(gross).scale);
  // Payment channel deposits always carry customer_fee_percent = 0 (per PaymentChannelContractAssembler).
  const depositFee = calculateFlooredFee(gross, invoice.feeRate, 0, grossScale);
  const depositNet = subtractDecimalsClamped(gross, depositFee, grossScale);
  const blockHeight = 20_000_000 + (Number.parseInt(deterministicHashHex(depositId, 6), 16) % 5_000_000);

  return {
    event_id: eventId,
    event_type: eventType,
    version: 1,
    occurred_at: occurredAt,
    data: {
      id: depositId,
      payment_channel_id: paymentChannelId,
      project_id: invoice.project_id,
      payment_channel_external_id: invoice.external_order_id,
      status: depositStatus,
      is_final: depositStatus === "confirmed",
      is_test: true,
      currency: invoice.token,
      network: invoice.network,
      chain_id: networkMeta.chainId,
      gross,
      fee: depositFee,
      net: depositNet,
      applied_fee_percent: Number(feeRateToPercentString(invoice.feeRate)),
      customer_fee_percent: 0,
      tx_hash: buildDeterministicTxHash(invoice.network, depositId),
      transfer_id: transferId,
      source_address: buildDeterministicDepositAddress(invoice.network, `sender:${depositId}`),
      destination_address: invoice.depositAddress,
      block_height: blockHeight,
      created_at: invoice.createdAt,
      updated_at: occurredAt,
      ...(depositStatus === "confirmed" ? { confirmed_at: occurredAt } : {}),
    },
  };
}

/**
 * Builds a canonical Paymos RFC 9457 ProblemDetails object for testing error UI states in Storybook.
 */
export function createMockProblemDetails(input: {
  status: number;
  code: string;
  detail: string;
  title?: string;
  field?: string | null;
  errors?: readonly PaymosProblemErrorItem[];
  traceId?: string;
}): PaymosProblemDetails {
  const safeStatus =
    Number.isInteger(input.status) && input.status >= 400 && input.status <= 599
      ? input.status
      : 400;
  const safeCode = /^[a-z0-9_-]+$/i.test(input.code) ? input.code : "invalid_request";
  const title =
    input.title ??
    HTTP_STATUS_TITLES[safeStatus] ??
    (safeStatus >= 500 ? "Internal Server Error" : "Bad Request");

  return {
    type: `${PAYMOS_PROBLEM_TYPE_BASE}#${safeCode}`,
    title,
    status: safeStatus,
    detail: input.detail,
    code: safeCode,
    ...(input.field !== undefined ? { field: input.field } : {}),
    ...(input.errors !== undefined ? { errors: input.errors } : {}),
    ...(input.traceId !== undefined ? { trace_id: input.traceId } : {}),
  };
}

/**
 * Typed CSF helper for configuring `parameters: { paymos: buildPaymosStoryParameters(...) }` in stories.
 * Validates inputs eagerly so invalid token/network/status/amount combinations fail fast.
 */
export function buildPaymosStoryParameters(
  config: PaymosStoryConfig = {},
): PaymosStoryParameters {
  const previewInvoice = createMockInvoice({
    id: config.invoiceId,
    projectId: config.projectId,
    externalOrderId: config.externalOrderId,
    status: config.status ?? "awaiting_payment",
    token: config.token ?? "USDT",
    network: config.network,
    amount: config.amount ?? "49.00",
    currency: config.currency,
    feeRate: config.feeRate ?? PAYMOS_STANDARD_PROCESSING_FEE_RATE,
    customerFeePercent: config.customerFeePercent ?? 0,
    paidLate: config.paidLate,
  });

  return Object.freeze({
    status: previewInvoice.status,
    token: previewInvoice.token,
    network: previewInvoice.network,
    amount: previewInvoice.amount,
    currency: previewInvoice.currency,
    feeRate: previewInvoice.feeRate,
    customerFeePercent: previewInvoice.customerFeePercent,
    paidLate: previewInvoice.paidLateAt !== undefined,
    ...(config.invoiceId !== undefined ? { invoiceId: config.invoiceId } : {}),
    ...(config.projectId !== undefined ? { projectId: config.projectId } : {}),
    ...(config.externalOrderId !== undefined ? { externalOrderId: config.externalOrderId } : {}),
    problem: config.problem ?? null,
    autoMountAttribute: config.autoMountAttribute ?? true,
    exposeGlobalState: config.exposeGlobalState ?? true,
  });
}
