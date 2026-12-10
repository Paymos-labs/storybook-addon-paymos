import { describe, expect, it } from "vitest";
import {
  ADDON_ID,
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  EVENTS,
  getPaymosAssetCategory,
  getSupportedNetworksForToken,
  isPaymosDepositOnlyNetwork,
  isPaymosGoldToken,
  isPaymosInvoiceStatus,
  isPaymosNetwork,
  isPaymosStablecoin,
  isPaymosToken,
  isPaymosWebhookEvent,
  isPaymosWithdrawalNetwork,
  isSupportedTokenNetworkPair,
  isTerminalInvoiceStatus,
  MAX_WEBHOOK_TOLERANCE_SECONDS,
  MIN_WEBHOOK_TOLERANCE_SECONDS,
  normalizePaymosNetwork,
  normalizePaymosToken,
  PANEL_ID,
  PARAM_KEY,
  PAYMOS_DEPOSIT_ONLY_NETWORKS,
  PAYMOS_DOCS_OVERVIEW_URL,
  PAYMOS_DOCS_SERVER_SDKS_URL,
  PAYMOS_DOCS_SUPPORTED_CURRENCIES_URL,
  PAYMOS_DOCS_WEBHOOKS_URL,
  PAYMOS_GOLD_TOKENS,
  PAYMOS_INVOICE_STATUSES,
  PAYMOS_INVOICE_WEBHOOK_EVENTS,
  PAYMOS_NETWORK_METADATA,
  PAYMOS_NETWORKS,
  PAYMOS_PAYMENT_CHANNEL_WEBHOOK_EVENTS,
  PAYMOS_STABLECOINS,
  PAYMOS_STANDARD_PROCESSING_FEE_RATE,
  PAYMOS_TERMINAL_INVOICE_STATUSES,
  PAYMOS_TOKEN_NETWORK_MATRIX,
  PAYMOS_TOKENS,
  PAYMOS_WEBHOOK_EVENTS,
  PAYMOS_WITHDRAWAL_NETWORKS,
  PAYMOS_WITHDRAWAL_STATUSES,
  PAYMOS_WITHDRAWAL_WEBHOOK_EVENTS,
} from "../src/constants.js";

describe("constants — Paymos canonical assets, networks, statuses, and events", () => {
  it("defines canonical Storybook addon identifiers and unique event names", () => {
    expect(ADDON_ID).toBe("paymos/storybook-addon");
    expect(PANEL_ID).toBe("paymos/storybook-addon/panel");
    expect(PARAM_KEY).toBe("paymos");
    expect(EVENTS.STATE_UPDATED).toBe("paymos/storybook-addon/state-updated");
    expect(EVENTS.SIMULATE_WEBHOOK).toBe("paymos/storybook-addon/simulate-webhook");
    expect(EVENTS.VERIFY_WEBHOOK).toBe("paymos/storybook-addon/verify-webhook");
    expect(EVENTS.RESET).toBe("paymos/storybook-addon/reset");
    expect(new Set(Object.values(EVENTS)).size).toBe(Object.values(EVENTS).length);
  });

  it("separates the 4 fiat/crypto-pegged tokens from the gold-backed asset", () => {
    expect(PAYMOS_STABLECOINS).toEqual(["USDT", "USDC", "USD1", "DAI"]);
    expect(PAYMOS_GOLD_TOKENS).toEqual(["XAUT"]);
    expect(PAYMOS_TOKENS).toEqual(["USDT", "USDC", "USD1", "DAI", "XAUT"]);

    for (const coin of PAYMOS_STABLECOINS) {
      expect(isPaymosStablecoin(coin)).toBe(true);
      expect(isPaymosGoldToken(coin)).toBe(false);
      expect(isPaymosToken(coin)).toBe(true);
      expect(getPaymosAssetCategory(coin)).toBe("stablecoin");
    }
  });

  it("classifies the gold-backed asset distinctly and rejects unsupported tokens", () => {
    const goldAsset = PAYMOS_GOLD_TOKENS[0];
    expect(isPaymosStablecoin(goldAsset)).toBe(false);
    expect(isPaymosGoldToken(goldAsset)).toBe(true);
    expect(isPaymosToken(goldAsset)).toBe(true);
    expect(getPaymosAssetCategory(goldAsset)).toBe("gold_backed");
    expect(normalizePaymosToken(` ${goldAsset.toLowerCase()} `)).toBe(goldAsset);
    expect(normalizePaymosToken("BTC")).toBeNull();
    expect(isPaymosToken("ETH")).toBe(false);
    expect(isPaymosToken(null)).toBe(false);
  });

  it("defines all 13 deposit networks and 11 withdrawal networks with exact Network.cs chainIds", () => {
    expect(PAYMOS_NETWORKS).toHaveLength(13);
    expect(PAYMOS_WITHDRAWAL_NETWORKS).toHaveLength(11);
    expect(PAYMOS_DEPOSIT_ONLY_NETWORKS).toEqual(["NEAR", "SUI"]);
    expect(Object.keys(PAYMOS_NETWORK_METADATA)).toHaveLength(13);

    expect(PAYMOS_NETWORK_METADATA.TRC20.chainId).toBe(728126428);
    expect(PAYMOS_NETWORK_METADATA.ERC20.chainId).toBe(1);
    expect(PAYMOS_NETWORK_METADATA.BEP20.chainId).toBe(56);
    expect(PAYMOS_NETWORK_METADATA.POLYGON.chainId).toBe(137);
    expect(PAYMOS_NETWORK_METADATA.ARBITRUM.chainId).toBe(42161);
    expect(PAYMOS_NETWORK_METADATA.OPTIMISM.chainId).toBe(10);
    expect(PAYMOS_NETWORK_METADATA.BASE.chainId).toBe(8453);
    expect(PAYMOS_NETWORK_METADATA.TON.chainId).toBe(-239);
    expect(PAYMOS_NETWORK_METADATA.AVAX.chainId).toBe(43114);
    expect(PAYMOS_NETWORK_METADATA.PLASMA.chainId).toBe(9745);
    expect(PAYMOS_NETWORK_METADATA.SOL.chainId).toBe(-2);
    expect(PAYMOS_NETWORK_METADATA.NEAR.chainId).toBe(-15);
    expect(PAYMOS_NETWORK_METADATA.SUI.chainId).toBe(-21);

    expect(isPaymosDepositOnlyNetwork("NEAR")).toBe(true);
    expect(isPaymosDepositOnlyNetwork("SUI")).toBe(true);
    expect(isPaymosWithdrawalNetwork("NEAR")).toBe(false);
    expect(isPaymosWithdrawalNetwork("SUI")).toBe(false);
    expect(isPaymosWithdrawalNetwork("TRC20")).toBe(true);
    expect(isPaymosWithdrawalNetwork("TRON")).toBe(true);
    expect(isPaymosWithdrawalNetwork("PLASMA")).toBe(true);
  });

  it("normalizes canonical network wire codes and resists prototype-property lookups", () => {
    expect(normalizePaymosNetwork("TRON")).toBe("TRC20");
    expect(normalizePaymosNetwork(" trc20 ")).toBe("TRC20");
    expect(normalizePaymosNetwork("eth")).toBe("ERC20");
    expect(normalizePaymosNetwork("Ethereum")).toBe("ERC20");
    expect(normalizePaymosNetwork("BSC")).toBe("BEP20");
    expect(normalizePaymosNetwork("Avalanche")).toBe("AVAX");
    expect(normalizePaymosNetwork("Solana")).toBe("SOL");
    expect(normalizePaymosNetwork("MATIC")).toBe("POLYGON");
    expect(normalizePaymosNetwork("ARB")).toBe("ARBITRUM");
    expect(normalizePaymosNetwork("OP")).toBe("OPTIMISM");
    expect(normalizePaymosNetwork("UNKNOWN")).toBeNull();
    expect(normalizePaymosNetwork("")).toBeNull();
    expect(normalizePaymosNetwork(42)).toBeNull();

    // Prototype pollution / Object.prototype property lookup immunity
    for (const protoKey of ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"]) {
      expect(normalizePaymosNetwork(protoKey)).toBeNull();
      expect(getSupportedNetworksForToken(protoKey)).toEqual([]);
      expect(isSupportedTokenNetworkPair(protoKey, "ERC20")).toBe(false);
    }

    expect(isPaymosNetwork("TRON")).toBe(true);
    expect(isPaymosNetwork("BITCOIN")).toBe(false);
  });

  it("enforces Paymos USDT (11) and USDC (10) network support accurately", () => {
    expect(PAYMOS_TOKEN_NETWORK_MATRIX.USDT).toHaveLength(11);
    expect(PAYMOS_TOKEN_NETWORK_MATRIX.USDC).toHaveLength(10);

    expect(isSupportedTokenNetworkPair("USDT", "TRON")).toBe(true);
    expect(isSupportedTokenNetworkPair("USDT", "TON")).toBe(true);
    expect(isSupportedTokenNetworkPair("USDT", "PLASMA")).toBe(true);
    expect(isSupportedTokenNetworkPair("USDT", "BASE")).toBe(false);
    expect(isSupportedTokenNetworkPair("USDT", "SUI")).toBe(false);

    expect(isSupportedTokenNetworkPair("USDC", "BASE")).toBe(true);
    expect(isSupportedTokenNetworkPair("USDC", "SUI")).toBe(true);
    expect(isSupportedTokenNetworkPair("USDC", "TRC20")).toBe(false);
    expect(isSupportedTokenNetworkPair("USDC", "TON")).toBe(false);
    expect(isSupportedTokenNetworkPair("USDC", "PLASMA")).toBe(false);
  });

  it("enforces USD1 (ERC20, SOL), DAI (ERC20), and XAUT (ERC20) acceptance pairs", () => {
    expect(getSupportedNetworksForToken("USD1")).toEqual(["ERC20", "SOL"]);
    expect(getSupportedNetworksForToken("DAI")).toEqual(["ERC20"]);
    expect(getSupportedNetworksForToken("XAUT")).toEqual(["ERC20"]);

    expect(isSupportedTokenNetworkPair("USD1", "SOLANA")).toBe(true);
    expect(isSupportedTokenNetworkPair("USD1", "TRC20")).toBe(false);
    expect(isSupportedTokenNetworkPair("DAI", "ETH")).toBe(true);
    expect(isSupportedTokenNetworkPair("DAI", "BASE")).toBe(false);
    expect(isSupportedTokenNetworkPair("XAUT", "ERC20")).toBe(true);
    expect(isSupportedTokenNetworkPair("XAUT", "TRC20")).toBe(false);
  });

  it("defines canonical 9 invoice statuses, 5 terminal statuses, and 7 withdrawal statuses", () => {
    expect(PAYMOS_INVOICE_STATUSES).toHaveLength(9);
    expect(PAYMOS_TERMINAL_INVOICE_STATUSES).toEqual([
      "paid",
      "paid_over",
      "underpaid",
      "expired",
      "cancelled",
    ]);
    expect(PAYMOS_WITHDRAWAL_STATUSES).toHaveLength(7);

    expect(isPaymosInvoiceStatus("paid")).toBe(true);
    expect(isPaymosInvoiceStatus("awaiting_payment")).toBe(true);
    expect(isPaymosInvoiceStatus("paid_over")).toBe(true);
    expect(isPaymosInvoiceStatus("nonexistent")).toBe(false);
    expect(isTerminalInvoiceStatus("paid")).toBe(true);
    expect(isTerminalInvoiceStatus("confirming")).toBe(false);
  });

  it("defines all 18 canonical Paymos webhook event types across 3 categories", () => {
    expect(PAYMOS_INVOICE_WEBHOOK_EVENTS).toHaveLength(9);
    expect(PAYMOS_WITHDRAWAL_WEBHOOK_EVENTS).toHaveLength(6);
    expect(PAYMOS_PAYMENT_CHANNEL_WEBHOOK_EVENTS).toHaveLength(3);
    expect(PAYMOS_WEBHOOK_EVENTS).toHaveLength(18);

    expect(isPaymosWebhookEvent("invoice.paid")).toBe(true);
    expect(isPaymosWebhookEvent("invoice.paid_late")).toBe(true);
    expect(isPaymosWebhookEvent("withdrawal.completion_rewound")).toBe(true);
    expect(isPaymosWebhookEvent("payment_channel.deposit.confirmed")).toBe(true);
    expect(isPaymosWebhookEvent("invoice.unknown")).toBe(false);
  });

  it("pins canonical Paymos documentation URLs, tolerance bounds, and 1.0% standard rate", () => {
    expect(PAYMOS_STANDARD_PROCESSING_FEE_RATE).toBe("0.01");
    expect(DEFAULT_WEBHOOK_TOLERANCE_SECONDS).toBe(300);
    expect(MIN_WEBHOOK_TOLERANCE_SECONDS).toBe(0);
    expect(MAX_WEBHOOK_TOLERANCE_SECONDS).toBe(86_400);
    expect(PAYMOS_DOCS_OVERVIEW_URL).toBe("https://paymos.io/docs/overview");
    expect(PAYMOS_DOCS_WEBHOOKS_URL).toBe("https://paymos.io/docs/webhooks");
    expect(PAYMOS_DOCS_SERVER_SDKS_URL).toBe("https://paymos.io/docs/server-sdks");
    expect(PAYMOS_DOCS_SUPPORTED_CURRENCIES_URL).toBe(
      "https://paymos.io/docs/supported-currencies",
    );
  });
});
