/** Canonical Storybook addon identifier. */
export const ADDON_ID = "paymos/storybook-addon" as const;

/** Canonical Storybook panel identifier. */
export const PANEL_ID = `${ADDON_ID}/panel` as const;

/** Story parameter key (`parameters: { paymos: ... }`). */
export const PARAM_KEY = "paymos" as const;

/** Channel events exchanged between Storybook Manager panel and Preview decorator. */
export const EVENTS = {
  STATE_UPDATED: `${ADDON_ID}/state-updated`,
  STATE_SYNC: `${ADDON_ID}/state-sync`,
  REQUEST_STATE: `${ADDON_ID}/request-state`,
  SIMULATE_WEBHOOK: `${ADDON_ID}/simulate-webhook`,
  VERIFY_WEBHOOK: `${ADDON_ID}/verify-webhook`,
  RESET: `${ADDON_ID}/reset`,
} as const;

export type PaymosAddonEventName = (typeof EVENTS)[keyof typeof EVENTS];

export const PAYMOS_API_BASE_URL = "https://api.paymos.io" as const;
export const PAYMOS_CHECKOUT_BASE_URL = "https://pay.paymos.io" as const;
export const PAYMOS_DOCS_OVERVIEW_URL = "https://paymos.io/docs/overview" as const;
export const PAYMOS_DOCS_WEBHOOKS_URL = "https://paymos.io/docs/webhooks" as const;
export const PAYMOS_DOCS_SERVER_SDKS_URL = "https://paymos.io/docs/server-sdks" as const;
export const PAYMOS_DOCS_SUPPORTED_CURRENCIES_URL =
  "https://paymos.io/docs/supported-currencies" as const;
export const PAYMOS_PROBLEM_TYPE_BASE = "https://paymos.io/docs/errors/codes" as const;
export const PAYMOS_PROBLEM_CONTENT_TYPE = "application/problem+json; charset=utf-8" as const;

export const PAYMOS_WEBHOOK_SIGNATURE_HEADER = "X-Webhook-Signature" as const;
export const PAYMOS_WEBHOOK_TIMESTAMP_HEADER = "X-Webhook-Timestamp" as const;
export const PAYMOS_WEBHOOK_ID_HEADER = "X-Webhook-Id" as const;

export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;
export const MIN_WEBHOOK_TOLERANCE_SECONDS = 0;
export const MAX_WEBHOOK_TOLERANCE_SECONDS = 86_400;

/**
 * Standard incoming processing fee rate for Paymos merchants (1.0% per settled incoming transfer,
 * floored to the asset's smallest unit). Reduced 0.3% Enterprise rates are granted on request.
 */
export const PAYMOS_STANDARD_PROCESSING_FEE_RATE = "0.01" as const;

/** Supported Paymos stablecoins (4). XAUT is a gold-backed asset tracked separately. */
export const PAYMOS_STABLECOINS = ["USDT", "USDC", "USD1", "DAI"] as const;

/** Supported Paymos gold-backed asset (1). Never classify XAUT as a stablecoin. */
export const PAYMOS_GOLD_TOKENS = ["XAUT"] as const;

/** Alias for {@link PAYMOS_GOLD_TOKENS}. */
export const PAYMOS_GOLD_BACKED_ASSETS = PAYMOS_GOLD_TOKENS;

/** All 5 accepted Paymos settlement assets: 4 stablecoins plus 1 gold-backed asset (XAUT). */
export const PAYMOS_TOKENS = [...PAYMOS_STABLECOINS, ...PAYMOS_GOLD_TOKENS] as const;

/** Alias for {@link PAYMOS_TOKENS}. */
export const PAYMOS_ACCEPTED_ASSETS = PAYMOS_TOKENS;

/** All 13 mainnet networks supported by Paymos for deposits (invoices and Payment Channels). */
export const PAYMOS_NETWORKS = [
  "TRC20",
  "ERC20",
  "BEP20",
  "POLYGON",
  "ARBITRUM",
  "OPTIMISM",
  "BASE",
  "TON",
  "AVAX",
  "SOL",
  "NEAR",
  "PLASMA",
  "SUI",
] as const;

/** Alias for {@link PAYMOS_NETWORKS}. */
export const PAYMOS_DEPOSIT_NETWORKS = PAYMOS_NETWORKS;

/**
 * All 11 mainnet networks supported for merchant withdrawals.
 * `NEAR` and `SUI` are deposit-only and cannot be used for withdrawals.
 */
export const PAYMOS_WITHDRAWAL_NETWORKS = [
  "TRC20",
  "ERC20",
  "BEP20",
  "POLYGON",
  "ARBITRUM",
  "OPTIMISM",
  "BASE",
  "TON",
  "AVAX",
  "SOL",
  "PLASMA",
] as const;

/** Deposit-only networks excluded from withdrawal routes. */
export const PAYMOS_DEPOSIT_ONLY_NETWORKS = ["NEAR", "SUI"] as const;

export type PaymosStablecoin = (typeof PAYMOS_STABLECOINS)[number];
export type PaymosGoldToken = (typeof PAYMOS_GOLD_TOKENS)[number];
export type PaymosToken = (typeof PAYMOS_TOKENS)[number];
export type PaymosAcceptedAsset = PaymosToken;
export type PaymosAssetCategory = "stablecoin" | "gold_backed";
export type PaymosNetwork = (typeof PAYMOS_NETWORKS)[number];
export type PaymosDepositNetwork = PaymosNetwork;
export type PaymosWithdrawalNetwork = (typeof PAYMOS_WITHDRAWAL_NETWORKS)[number];
export type PaymosDepositOnlyNetwork = (typeof PAYMOS_DEPOSIT_ONLY_NETWORKS)[number];

export type PaymosNetworkAlias =
  | "TRON"
  | "ETH"
  | "ETHEREUM"
  | "BSC"
  | "AVALANCHE"
  | "SOLANA"
  | "MATIC"
  | "ARB"
  | "OP";

export type PaymosNetworkInput = PaymosNetwork | PaymosNetworkAlias | (string & {});

/** Common chain-name aliases normalized to Paymos canonical wire network codes. */
export const PAYMOS_NETWORK_ALIASES: Readonly<Record<PaymosNetworkAlias, PaymosNetwork>> = {
  TRON: "TRC20",
  ETH: "ERC20",
  ETHEREUM: "ERC20",
  BSC: "BEP20",
  AVALANCHE: "AVAX",
  SOLANA: "SOL",
  MATIC: "POLYGON",
  ARB: "ARBITRUM",
  OP: "OPTIMISM",
};

export type PaymosAddressFamily = "tron" | "evm" | "solana" | "ton" | "near" | "sui";

export interface PaymosNetworkMetadata {
  readonly code: PaymosNetwork;
  readonly displayName: string;
  readonly chainId: number;
  readonly addressFamily: PaymosAddressFamily;
  readonly supportsDeposits: true;
  readonly supportsWithdrawals: boolean;
}

/** Metadata for all 13 Paymos mainnet deposit networks. */
export const PAYMOS_NETWORK_METADATA: Readonly<Record<PaymosNetwork, PaymosNetworkMetadata>> = {
  TRC20: {
    code: "TRC20",
    displayName: "Tron (TRC20)",
    chainId: 728126428,
    addressFamily: "tron",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  ERC20: {
    code: "ERC20",
    displayName: "Ethereum (ERC20)",
    chainId: 1,
    addressFamily: "evm",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  BEP20: {
    code: "BEP20",
    displayName: "BSC (BEP20)",
    chainId: 56,
    addressFamily: "evm",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  POLYGON: {
    code: "POLYGON",
    displayName: "Polygon",
    chainId: 137,
    addressFamily: "evm",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  ARBITRUM: {
    code: "ARBITRUM",
    displayName: "Arbitrum",
    chainId: 42161,
    addressFamily: "evm",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  OPTIMISM: {
    code: "OPTIMISM",
    displayName: "Optimism",
    chainId: 10,
    addressFamily: "evm",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  BASE: {
    code: "BASE",
    displayName: "Base",
    chainId: 8453,
    addressFamily: "evm",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  TON: {
    code: "TON",
    displayName: "TON",
    chainId: -239,
    addressFamily: "ton",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  AVAX: {
    code: "AVAX",
    displayName: "Avalanche (C-Chain)",
    chainId: 43114,
    addressFamily: "evm",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  SOL: {
    code: "SOL",
    displayName: "Solana",
    chainId: -2,
    addressFamily: "solana",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  NEAR: {
    code: "NEAR",
    displayName: "NEAR (deposit-only)",
    chainId: -15,
    addressFamily: "near",
    supportsDeposits: true,
    supportsWithdrawals: false,
  },
  PLASMA: {
    code: "PLASMA",
    displayName: "Plasma",
    chainId: 9745,
    addressFamily: "evm",
    supportsDeposits: true,
    supportsWithdrawals: true,
  },
  SUI: {
    code: "SUI",
    displayName: "Sui (deposit-only)",
    chainId: -21,
    addressFamily: "sui",
    supportsDeposits: true,
    supportsWithdrawals: false,
  },
};

/**
 * Canonical Paymos token-to-network acceptance matrix (13 deposit networks):
 * - USDT: 11 networks (all except BASE, SUI)
 * - USDC: 10 networks (all except TRC20, TON, PLASMA)
 * - USD1: ERC20, SOL
 * - DAI: ERC20
 * - XAUT (gold-backed asset): ERC20
 */
export const PAYMOS_TOKEN_NETWORK_MATRIX: Readonly<Record<PaymosToken, readonly PaymosNetwork[]>> =
  {
    USDT: [
      "TRC20",
      "ERC20",
      "BEP20",
      "POLYGON",
      "ARBITRUM",
      "OPTIMISM",
      "TON",
      "AVAX",
      "SOL",
      "NEAR",
      "PLASMA",
    ],
    USDC: [
      "ERC20",
      "BEP20",
      "POLYGON",
      "ARBITRUM",
      "OPTIMISM",
      "BASE",
      "AVAX",
      "SOL",
      "NEAR",
      "SUI",
    ],
    USD1: ["ERC20", "SOL"],
    DAI: ["ERC20"],
    XAUT: ["ERC20"],
  };

/** Canonical Paymos Merchant API v1 invoice statuses (9). */
export const PAYMOS_INVOICE_STATUSES = [
  "awaiting_client",
  "awaiting_payment",
  "confirming",
  "underpaid_waiting",
  "paid",
  "paid_over",
  "underpaid",
  "expired",
  "cancelled",
] as const;

/** Terminal invoice statuses that do not regress on out-of-order events. */
export const PAYMOS_TERMINAL_INVOICE_STATUSES = [
  "paid",
  "paid_over",
  "underpaid",
  "expired",
  "cancelled",
] as const;

/** Canonical Paymos withdrawal statuses (7). */
export const PAYMOS_WITHDRAWAL_STATUSES = [
  "created",
  "pending_review",
  "signed",
  "cancelling",
  "completed",
  "failed",
  "cancelled",
] as const;

/** Terminal withdrawal statuses (`is_final: true`). */
export const PAYMOS_TERMINAL_WITHDRAWAL_STATUSES = ["completed", "failed", "cancelled"] as const;

/** Canonical Payment Channel statuses. */
export const PAYMOS_PAYMENT_CHANNEL_STATUSES = ["active", "blocked", "provisioning"] as const;

/** Canonical Payment Channel deposit statuses. */
export const PAYMOS_DEPOSIT_STATUSES = ["confirming", "reorged", "confirmed"] as const;

/** Canonical invoice webhook event types (9; `invoice.paid_late` is additive and note-only). */
export const PAYMOS_INVOICE_WEBHOOK_EVENTS = [
  "invoice.awaiting_payment",
  "invoice.confirming",
  "invoice.underpaid_waiting",
  "invoice.paid",
  "invoice.paid_over",
  "invoice.underpaid",
  "invoice.expired",
  "invoice.cancelled",
  "invoice.paid_late",
] as const;

/** Canonical withdrawal webhook event types (6). */
export const PAYMOS_WITHDRAWAL_WEBHOOK_EVENTS = [
  "withdrawal.created",
  "withdrawal.processing",
  "withdrawal.completed",
  "withdrawal.failed",
  "withdrawal.cancelled",
  "withdrawal.completion_rewound",
] as const;

/** Canonical Payment Channel deposit webhook event types (3). */
export const PAYMOS_PAYMENT_CHANNEL_WEBHOOK_EVENTS = [
  "payment_channel.deposit.confirming",
  "payment_channel.deposit.reorged",
  "payment_channel.deposit.confirmed",
] as const;

/** All 18 canonical Paymos webhook event types. */
export const PAYMOS_WEBHOOK_EVENTS = [
  ...PAYMOS_INVOICE_WEBHOOK_EVENTS,
  ...PAYMOS_WITHDRAWAL_WEBHOOK_EVENTS,
  ...PAYMOS_PAYMENT_CHANNEL_WEBHOOK_EVENTS,
] as const;

/** Alias for {@link PAYMOS_WEBHOOK_EVENTS}. */
export const PAYMOS_WEBHOOK_EVENT_TYPES = PAYMOS_WEBHOOK_EVENTS;

export type PaymosInvoiceStatus = (typeof PAYMOS_INVOICE_STATUSES)[number];
export type PaymosTerminalInvoiceStatus = (typeof PAYMOS_TERMINAL_INVOICE_STATUSES)[number];
export type PaymosWithdrawalStatus = (typeof PAYMOS_WITHDRAWAL_STATUSES)[number];
export type PaymosPaymentChannelStatus = (typeof PAYMOS_PAYMENT_CHANNEL_STATUSES)[number];
export type PaymosDepositStatus = (typeof PAYMOS_DEPOSIT_STATUSES)[number];
export type PaymosInvoiceWebhookEvent = (typeof PAYMOS_INVOICE_WEBHOOK_EVENTS)[number];
export type PaymosWithdrawalWebhookEvent = (typeof PAYMOS_WITHDRAWAL_WEBHOOK_EVENTS)[number];
export type PaymosPaymentChannelWebhookEvent =
  (typeof PAYMOS_PAYMENT_CHANNEL_WEBHOOK_EVENTS)[number];
export type PaymosWebhookEventType = (typeof PAYMOS_WEBHOOK_EVENTS)[number];

const STABLECOIN_SET: ReadonlySet<string> = new Set(PAYMOS_STABLECOINS);
const GOLD_TOKEN_SET: ReadonlySet<string> = new Set(PAYMOS_GOLD_TOKENS);
const TOKEN_SET: ReadonlySet<string> = new Set(PAYMOS_TOKENS);
const NETWORK_SET: ReadonlySet<string> = new Set(PAYMOS_NETWORKS);
const NETWORK_ALIAS_MAP: ReadonlyMap<string, PaymosNetwork> = new Map(
  Object.entries(PAYMOS_NETWORK_ALIASES) as Array<[string, PaymosNetwork]>,
);
const TOKEN_NETWORK_MAP: ReadonlyMap<string, readonly PaymosNetwork[]> = new Map(
  Object.entries(PAYMOS_TOKEN_NETWORK_MATRIX),
);
const WITHDRAWAL_NETWORK_SET: ReadonlySet<string> = new Set(PAYMOS_WITHDRAWAL_NETWORKS);
const DEPOSIT_ONLY_NETWORK_SET: ReadonlySet<string> = new Set(PAYMOS_DEPOSIT_ONLY_NETWORKS);
const INVOICE_STATUS_SET: ReadonlySet<string> = new Set(PAYMOS_INVOICE_STATUSES);
const TERMINAL_INVOICE_STATUS_SET: ReadonlySet<string> = new Set(PAYMOS_TERMINAL_INVOICE_STATUSES);
const WEBHOOK_EVENT_SET: ReadonlySet<string> = new Set(PAYMOS_WEBHOOK_EVENTS);

export function isPaymosStablecoin(value: unknown): value is PaymosStablecoin {
  return typeof value === "string" && STABLECOIN_SET.has(value.trim().toUpperCase());
}

export function isPaymosGoldToken(value: unknown): value is PaymosGoldToken {
  return typeof value === "string" && GOLD_TOKEN_SET.has(value.trim().toUpperCase());
}

export function isPaymosToken(value: unknown): value is PaymosToken {
  return typeof value === "string" && TOKEN_SET.has(value.trim().toUpperCase());
}

export function normalizePaymosToken(value: string): PaymosToken | null {
  if (typeof value !== "string") return null;
  const upper = value.trim().toUpperCase();
  return TOKEN_SET.has(upper) ? (upper as PaymosToken) : null;
}

export function getPaymosAssetCategory(token: PaymosToken): PaymosAssetCategory {
  return token === "XAUT" ? "gold_backed" : "stablecoin";
}

/**
 * Normalizes a Paymos canonical wire network code (`TRC20`, `ERC20`, `BEP20`, `AVAX`, `SOL`, ...)
 * or common chain alias (`TRON`, `ETH`, `BSC`, `AVALANCHE`, `SOLANA`, ...) into its canonical code.
 */
export function normalizePaymosNetwork(network: unknown): PaymosNetwork | null {
  if (typeof network !== "string") return null;
  const upper = network.trim().toUpperCase();
  if (upper === "") return null;
  if (NETWORK_SET.has(upper)) {
    return upper as PaymosNetwork;
  }
  return NETWORK_ALIAS_MAP.get(upper) ?? null;
}

export function isPaymosNetwork(network: unknown): boolean {
  return normalizePaymosNetwork(network) !== null;
}

export function isPaymosWithdrawalNetwork(network: unknown): boolean {
  const normalized = normalizePaymosNetwork(network);
  return normalized !== null && WITHDRAWAL_NETWORK_SET.has(normalized);
}

export function isPaymosDepositOnlyNetwork(network: unknown): boolean {
  const normalized = normalizePaymosNetwork(network);
  return normalized !== null && DEPOSIT_ONLY_NETWORK_SET.has(normalized);
}

export function getSupportedNetworksForToken(token: unknown): readonly PaymosNetwork[] {
  if (typeof token !== "string") return [];
  const normalized = normalizePaymosToken(token);
  if (normalized === null) return [];
  return TOKEN_NETWORK_MAP.get(normalized) ?? [];
}

export function isSupportedTokenNetworkPair(token: unknown, network: unknown): boolean {
  if (typeof token !== "string") return false;
  const normalizedToken = normalizePaymosToken(token);
  const normalizedNetwork = normalizePaymosNetwork(network);
  if (normalizedToken === null || normalizedNetwork === null) return false;
  const supported = TOKEN_NETWORK_MAP.get(normalizedToken);
  return supported !== undefined && supported.includes(normalizedNetwork);
}

export function isPaymosInvoiceStatus(status: unknown): status is PaymosInvoiceStatus {
  return typeof status === "string" && INVOICE_STATUS_SET.has(status);
}

export function isTerminalInvoiceStatus(status: unknown): status is PaymosTerminalInvoiceStatus {
  return typeof status === "string" && TERMINAL_INVOICE_STATUS_SET.has(status);
}

export function isPaymosWebhookEvent(eventType: unknown): eventType is PaymosWebhookEventType {
  return typeof eventType === "string" && WEBHOOK_EVENT_SET.has(eventType);
}
