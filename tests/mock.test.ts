import { describe, expect, it } from "vitest";
import {
  buildDeterministicDepositAddress,
  buildPaymosStoryParameters,
  createMockInvoice,
  createMockProblemDetails,
  createMockWebhookEvent,
  isValidNonNegativeDecimal,
  isValidPositiveDecimal,
} from "../src/mock.js";
import { PAYMOS_WEBHOOK_EVENTS } from "../src/constants.js";

describe("mock builders — deterministic Sandbox invoices, webhooks, ProblemDetails, and CSF params", () => {
  it("builds deterministic Sandbox invoices with canonical 1.0% processing rate and pay.paymos.io checkout URL", () => {
    const a = createMockInvoice({
      token: "USDT",
      network: "TRON",
      amount: "100.00",
      status: "paid",
    });
    const b = createMockInvoice({
      token: "USDT",
      network: "TRC20",
      amount: "100.00",
      status: "paid",
    });

    expect(a).toEqual(b);
    expect(a.isSandbox).toBe(true);
    expect(a.is_test).toBe(true);
    expect(a.network).toBe("TRC20");
    expect(a.assetCategory).toBe("stablecoin");
    expect(a.expectedAmount).toBe("100.00");
    expect(a.feeRate).toBe("0.01");
    expect(a.feeAmount).toBe("1.00");
    expect(a.netAmount).toBe("99.00");
    expect(a.paidAmount).toBe("100.00");
    expect(a.remainingAmount).toBe("0.00");
    expect(a.is_final).toBe(true);
    expect(a.checkoutUrl).toBe(`https://pay.paymos.io/i/${a.id}`);
    expect(a.wire.invoice_id).toBe(a.id);
    expect(a.wire.payment?.network).toBe("TRC20");
  });

  it("rescales integer and 1-decimal amounts accurately without 100x or 10x shrink and preserves full remaining precision", () => {
    const wholePaid = createMockInvoice({ amount: "100", status: "paid" });
    expect(wholePaid.expectedAmount).toBe("100.00");
    expect(wholePaid.paidAmount).toBe("100.00");
    expect(wholePaid.remainingAmount).toBe("0.00");
    expect(wholePaid.feeAmount).toBe("1.00");
    expect(wholePaid.netAmount).toBe("99.00");

    const oneDecimalConfirming = createMockInvoice({ amount: "49.5", status: "confirming" });
    expect(oneDecimalConfirming.expectedAmount).toBe("49.50");
    expect(oneDecimalConfirming.paidAmount).toBe("49.50");
    expect(oneDecimalConfirming.remainingAmount).toBe("0.00");

    const highPrecisionRemaining = createMockInvoice({
      amount: "10.00",
      status: "underpaid_waiting",
      paidAmount: "9.999999",
    });
    expect(highPrecisionRemaining.remainingAmount).toBe("0.000001");
  });

  it("applies Paymos FeeCalculator customerFeePercent (0, 50, 100) and floors fees downward", () => {
    // 0% pass-through: merchant pays entire fee
    const merchantPays = createMockInvoice({
      token: "USDT",
      network: "ARBITRUM",
      amount: "100.00",
      status: "paid",
      feeRate: "0.01",
      customerFeePercent: 0,
    });
    expect(merchantPays.expectedAmount).toBe("100.00");
    expect(merchantPays.paidAmount).toBe("100.00");
    expect(merchantPays.feeAmount).toBe("1.00");
    expect(merchantPays.netAmount).toBe("99.00");

    // 50% pass-through: split evenly between payer and merchant
    const split = createMockInvoice({
      token: "USDT",
      network: "ARBITRUM",
      amount: "100.00",
      status: "paid",
      feeRate: "0.01",
      customerFeePercent: 50,
    });
    expect(split.expectedAmount).toBe("100.50");
    expect(split.paidAmount).toBe("100.50");
    expect(split.feeAmount).toBe("1.00");
    expect(split.netAmount).toBe("99.50");

    // 100% pass-through: payer covers entire fee, merchant receives exact original amount
    const payerPays = createMockInvoice({
      token: "USDT",
      network: "ARBITRUM",
      amount: "100.00",
      status: "paid",
      feeRate: "0.01",
      customerFeePercent: 100,
    });
    expect(payerPays.expectedAmount).toBe("101.00");
    expect(payerPays.paidAmount).toBe("101.00");
    expect(payerPays.feeAmount).toBe("1.00");
    expect(payerPays.netAmount).toBe("100.00");

    // Floored downward rounding: 10.99 * 0.01 = 0.1099 -> 0.10
    const floored = createMockInvoice({
      token: "USDT",
      network: "ARBITRUM",
      amount: "10.99",
      status: "paid",
      feeRate: "0.01",
    });
    expect(floored.feeAmount).toBe("0.10");
    expect(floored.netAmount).toBe("10.89");

    // Tiny transfer floors to zero processing charge
    const tiny = createMockInvoice({
      token: "USDC",
      network: "BASE",
      amount: "0.00001",
      status: "paid",
      feeRate: "0.01",
    });
    expect(tiny.feeAmount).toBe("0.00000");
    expect(tiny.netAmount).toBe("0.00001");
  });

  it("reports zero feeAmount and netAmount on unpaid, expired, and cancelled invoices", () => {
    for (const status of ["awaiting_client", "awaiting_payment", "expired", "cancelled"] as const) {
      const invoice = createMockInvoice({ amount: "100.00", status });
      expect(invoice.paidAmount).toBe("0.00");
      expect(invoice.feeAmount).toBe("0.00");
      expect(invoice.netAmount).toBe("0.00");
    }
  });

  it("computes feeAmount and netAmount on actual received paidAmount for paid_over, underpaid, and late payments", () => {
    const overpaid = createMockInvoice({ status: "paid_over", amount: "100.00" });
    expect(overpaid.paidAmount).toBe("110.00");
    expect(overpaid.remainingAmount).toBe("0.00");
    expect(overpaid.feeAmount).toBe("1.10");
    expect(overpaid.netAmount).toBe("108.90");
    expect(overpaid.is_final).toBe(true);

    const underpaid = createMockInvoice({ status: "underpaid", amount: "100.00" });
    expect(underpaid.paidAmount).toBe("50.00");
    expect(underpaid.remainingAmount).toBe("50.00");
    expect(underpaid.feeAmount).toBe("0.50");
    expect(underpaid.netAmount).toBe("49.50");
    expect(underpaid.is_final).toBe(true);
    expect("paid_late_at" in underpaid.wire).toBe(false);

    const lateWithReceived = createMockInvoice({
      status: "expired",
      amount: "100.00",
      paidLate: true,
      paidAmount: "100.00",
    });
    expect(lateWithReceived.feeAmount).toBe("1.00");
    expect(lateWithReceived.netAmount).toBe("99.00");
    expect(lateWithReceived.paidLateAt).toBeDefined();
  });

  it("handles gold-backed XAUT cleanly and defaults to ERC20 when network is omitted", () => {
    const xaut = createMockInvoice({
      token: "XAUT",
      amount: "0.25",
      status: "confirming",
    });
    expect(xaut.token).toBe("XAUT");
    expect(xaut.assetCategory).toBe("gold_backed");
    expect(xaut.network).toBe("ERC20");
    expect(xaut.depositAddress).toMatch(/^0x[0-9a-f]{40}$/);
  });

  it("generates format-appropriate deterministic deposit addresses across all 6 address families and rejects invalid networks", () => {
    expect(buildDeterministicDepositAddress("TRC20", "s1")).toMatch(/^T[1-9A-HJ-NP-Za-km-z]{33}$/);
    expect(buildDeterministicDepositAddress("ERC20", "s1")).toMatch(/^0x[0-9a-f]{40}$/);
    expect(buildDeterministicDepositAddress("SOL", "s1")).toMatch(/^[1-9A-HJ-NP-Za-km-z]{44}$/);
    expect(buildDeterministicDepositAddress("TON", "s1")).toMatch(/^0:[0-9a-f]{64}$/);
    expect(buildDeterministicDepositAddress("NEAR", "s1")).toMatch(/^sandbox-[0-9a-f]{12}\.near$/);
    expect(buildDeterministicDepositAddress("SUI", "s1")).toMatch(/^0x[0-9a-f]{64}$/);
    expect(buildDeterministicDepositAddress("TRON", "s1")).toBe(
      buildDeterministicDepositAddress("TRC20", "s1"),
    );

    expect(() => buildDeterministicDepositAddress("constructor", "s1")).toThrow(
      /Unsupported Paymos network/,
    );
    expect(() => buildDeterministicDepositAddress("__proto__", "s1")).toThrow(
      /Unsupported Paymos network/,
    );
    expect(() => buildDeterministicDepositAddress("BTC", "s1")).toThrow(
      /Unsupported Paymos network/,
    );
  });

  it("omits payment section on awaiting_client and omits order.network on fiat-priced invoices", () => {
    const awaitingClient = createMockInvoice({
      status: "awaiting_client",
      currency: "USD",
      token: "USDT",
      network: "TRC20",
      amount: "25.00",
    });
    expect(awaitingClient.wire.payment).toBeUndefined();
    expect(awaitingClient.wire.order.currency).toBe("USD");
    expect(awaitingClient.wire.order.network).toBeUndefined();
  });

  it("models additive paid_late_at only on expired or underpaid invoices", () => {
    const lateExpired = createMockInvoice({ status: "expired", amount: "50.00", paidLate: true });
    expect(lateExpired.status).toBe("expired");
    expect(lateExpired.paidLateAt).toBeDefined();
    expect(lateExpired.wire.paid_late_at).toBe(lateExpired.paidLateAt);

    const lateUnderpaid = createMockInvoice({ status: "underpaid", amount: "50.00", paidLate: true });
    expect(lateUnderpaid.status).toBe("underpaid");
    expect(lateUnderpaid.paidLateAt).toBeDefined();

    expect(() => createMockInvoice({ status: "paid", paidLate: true })).toThrow(/paidLate/);
    expect(() => createMockInvoice({ status: "awaiting_payment", paidLate: true })).toThrow(/paidLate/);
  });

  it("rejects unsupported token-network combinations against Paymos acceptance matrix", () => {
    expect(() => createMockInvoice({ token: "XAUT", network: "TRC20" })).toThrow(/not accepted/);
    expect(() => createMockInvoice({ token: "USDC", network: "TRC20" })).toThrow(/not accepted/);
    expect(() => createMockInvoice({ token: "USDT", network: "BASE" })).toThrow(/not accepted/);
    expect(() => createMockInvoice({ token: "USDT", network: "SUI" })).toThrow(/not accepted/);
    expect(() => createMockInvoice({ token: "DAI", network: "SOL" })).toThrow(/not accepted/);
    expect(() => createMockInvoice({ token: "USD1", network: "TRC20" })).toThrow(/not accepted/);
  });

  it("rejects invalid amounts, fee rates, customerFeePercent, statuses, IDs, and non-HTTPS checkout URLs", () => {
    expect(() => createMockInvoice({ amount: "0" })).toThrow(/positive decimal/);
    expect(() => createMockInvoice({ amount: "-10.00" })).toThrow(/positive decimal/);
    expect(() => createMockInvoice({ amount: "NaN" })).toThrow(/positive decimal/);
    expect(() => createMockInvoice({ feeRate: "1.5" })).toThrow(/feeRate/);
    expect(() => createMockInvoice({ feeRate: "-0.01" })).toThrow(/feeRate/);
    expect(() => createMockInvoice({ customerFeePercent: 101 })).toThrow(/customerFeePercent/);
    expect(() => createMockInvoice({ customerFeePercent: -1 })).toThrow(/customerFeePercent/);
    expect(() =>
      createMockInvoice({ status: "pending" as unknown as "awaiting_payment" }),
    ).toThrow(/Unsupported Paymos invoice status/);
    expect(() => createMockInvoice({ checkoutBaseUrl: "http://pay.paymos.io" })).toThrow(/https/);
    expect(() => createMockInvoice({ checkoutBaseUrl: "https://user:pass@pay.paymos.io" })).toThrow(
      /credentials/,
    );
    expect(() => createMockInvoice({ id: "inv/../../evil" })).toThrow(/id must match/);

    expect(isValidPositiveDecimal("49.00")).toBe(true);
    expect(isValidPositiveDecimal("0.00")).toBe(false);
    expect(isValidNonNegativeDecimal("0.00")).toBe(true);
    expect(isValidNonNegativeDecimal("-0.01")).toBe(false);
  });

  it("builds canonical v1 webhook envelopes for all 9 invoice events including additive invoice.paid_late", () => {
    const invoiceEvents = PAYMOS_WEBHOOK_EVENTS.filter((e) => e.startsWith("invoice."));
    expect(invoiceEvents).toHaveLength(9);

    for (const eventType of invoiceEvents) {
      const evt = createMockWebhookEvent(eventType, {
        invoice: { token: "USDT", network: "TRC20", amount: "42.00" },
      });
      expect(evt.version).toBe(1);
      expect(evt.event_type).toBe(eventType);
      expect(evt.event_id).toMatch(/^evt_sbx_/);
      expect(evt.data.is_test).toBe(true);

      if (eventType === "invoice.paid_late") {
        expect(evt.data.status).toBe("expired");
        expect(typeof evt.data.paid_late_at).toBe("number");
      }
    }
  });

  it("builds canonical v1 withdrawal webhook envelopes with external_order_id, failed_at, cancelled_at and rejects NEAR/SUI", () => {
    const withdrawalEvents = PAYMOS_WEBHOOK_EVENTS.filter((e) => e.startsWith("withdrawal."));
    expect(withdrawalEvents).toHaveLength(6);

    for (const eventType of withdrawalEvents) {
      const evt = createMockWebhookEvent(eventType, {
        invoice: { token: "USDT", network: "TRC20", amount: "42.00" },
      });
      expect(evt.version).toBe(1);
      expect(evt.data.is_test).toBe(true);
      expect(typeof evt.data.external_order_id).toBe("string");
      if (eventType === "withdrawal.completion_rewound") {
        expect(evt.data.status).toBe("signed");
        expect(evt.data.is_final).toBe(false);
      }
      if (eventType === "withdrawal.completed") {
        expect(evt.data.status).toBe("completed");
        expect(evt.data.is_final).toBe(true);
        expect(typeof evt.data.completed_at).toBe("number");
      }
      if (eventType === "withdrawal.failed") {
        expect(evt.data.status).toBe("failed");
        expect(typeof evt.data.failed_at).toBe("number");
      }
      if (eventType === "withdrawal.cancelled") {
        expect(evt.data.status).toBe("cancelled");
        expect(typeof evt.data.cancelled_at).toBe("number");
      }
    }

    expect(() =>
      createMockWebhookEvent("withdrawal.completed", {
        invoice: { token: "USDT", network: "NEAR" },
      }),
    ).toThrow(/deposit-only/);
    expect(() =>
      createMockWebhookEvent("withdrawal.created", {
        invoice: { token: "USDC", network: "SUI" },
      }),
    ).toThrow(/deposit-only/);
  });

  it("builds canonical v1 payment_channel.deposit.* envelopes matching PaymentChannelDeposit wire fields", () => {
    const depositEvents = PAYMOS_WEBHOOK_EVENTS.filter((e) => e.startsWith("payment_channel."));
    expect(depositEvents).toHaveLength(3);

    for (const eventType of depositEvents) {
      const evt = createMockWebhookEvent(eventType, {
        invoice: { token: "USDT", network: "NEAR", amount: "15.00", customerFeePercent: 100 },
      });
      expect(evt.version).toBe(1);
      expect(evt.data.payment_channel_id).toMatch(/^pc_sbx_/);
      expect("channel_id" in evt.data).toBe(false);
      expect(evt.data.project_id).toBe("prj_sandbox_demo");
      expect(typeof evt.data.payment_channel_external_id).toBe("string");
      expect(evt.data.network).toBe("NEAR");
      expect(evt.data.chain_id).toBe(-15);
      expect(evt.data.gross).toBe("15.00");
      expect(evt.data.fee).toBe("0.15");
      expect(evt.data.net).toBe("14.85");
      expect(evt.data.applied_fee_percent).toBe(1);
      // Payment channel deposits always pin customer_fee_percent to 0
      expect(evt.data.customer_fee_percent).toBe(0);
      expect(typeof evt.data.tx_hash).toBe("string");
      expect(evt.data.transfer_id).toMatch(/^trf_sbx_/);
      expect(typeof evt.data.block_height).toBe("number");
      expect(typeof evt.data.updated_at).toBe("number");
      if (eventType === "payment_channel.deposit.confirmed") {
        expect(evt.data.status).toBe("confirmed");
        expect(evt.data.is_final).toBe(true);
        expect(typeof evt.data.confirmed_at).toBe("number");
      }
    }
  });

  it("rejects unknown webhook event types and negative occurredAt timestamps", () => {
    expect(() =>
      createMockWebhookEvent("invoice.fake" as unknown as "invoice.paid"),
    ).toThrow(/Unsupported Paymos webhook event/);
    expect(() =>
      createMockWebhookEvent("invoice.paid", { occurredAt: -5 }),
    ).toThrow(/occurredAt/);
  });

  it("builds RFC 9457 ProblemDetails with safe status clamping and code sanitization", () => {
    const problem = createMockProblemDetails({
      status: 422,
      code: "invalid_amount",
      detail: "Amount is below the network minimum.",
      field: "amount",
      traceId: "trc_sbx_1",
    });
    expect(problem).toEqual({
      type: "https://paymos.io/docs/errors/codes#invalid_amount",
      title: "Unprocessable Content",
      status: 422,
      detail: "Amount is below the network minimum.",
      code: "invalid_amount",
      field: "amount",
      trace_id: "trc_sbx_1",
    });

    const sanitized = createMockProblemDetails({
      status: 200,
      code: "bad code!#",
      detail: "Fallback check.",
    });
    expect(sanitized.status).toBe(400);
    expect(sanitized.code).toBe("invalid_request");
    expect(sanitized.type).toBe("https://paymos.io/docs/errors/codes#invalid_request");
  });

  it("builds frozen validated CSF story parameters via buildPaymosStoryParameters", () => {
    const problem = createMockProblemDetails({
      status: 401,
      code: "invalid_signature",
      detail: "Invalid Paymos webhook signature.",
    });
    const params = buildPaymosStoryParameters({
      status: "paid",
      token: "USDT",
      network: "TRON",
      amount: "99.50",
      problem,
    });
    expect(Object.isFrozen(params)).toBe(true);
    expect(params.network).toBe("TRC20");
    expect(params.status).toBe("paid");
    expect(params.amount).toBe("99.50");
    expect(params.problem).toEqual(problem);
    expect(params.autoMountAttribute).toBe(true);
    expect(params.exposeGlobalState).toBe(true);
  });
});
