import {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  EVENTS,
  getPaymosAssetCategory,
  getSupportedNetworksForToken,
  isPaymosWithdrawalNetwork,
  isSupportedTokenNetworkPair,
  normalizePaymosNetwork,
  normalizePaymosToken,
  PAYMOS_GOLD_TOKENS,
  PAYMOS_INVOICE_STATUSES,
  PAYMOS_INVOICE_WEBHOOK_EVENTS,
  PAYMOS_NETWORK_METADATA,
  PAYMOS_NETWORKS,
  PAYMOS_PAYMENT_CHANNEL_WEBHOOK_EVENTS,
  PAYMOS_STABLECOINS,
  PAYMOS_WEBHOOK_SIGNATURE_HEADER,
  PAYMOS_WITHDRAWAL_WEBHOOK_EVENTS,
  type PaymosInvoiceStatus,
  type PaymosNetwork,
  type PaymosToken,
  type PaymosWebhookEventType,
} from "./constants.js";
import {
  buildPaymosStoryParameters,
  createMockInvoice,
  createMockWebhookEvent,
  isValidPositiveDecimal,
  type CreateMockInvoiceOverrides,
  type PaymosMockInvoice,
  type PaymosMockWebhookEvent,
  type PaymosStoryConfig,
  type PaymosStoryParameters,
} from "./mock.js";
import type { PaymosSimulatedWebhookRecord, StorybookChannelLike } from "./preview.js";
import {
  generateEphemeralTestSecret,
  redactSecrets,
  signWebhookHeader,
  verifyWebhookSignature,
  type WebhookVerificationResult,
} from "./webhook-core.js";

const MAX_PANEL_WEBHOOK_LOG = 50;

export type PaymosPanelTab = "invoice" | "webhook" | "verify";

export interface PaymosPanelState {
  readonly activeTab: PaymosPanelTab;
  readonly config: PaymosStoryParameters;
  readonly invoice: PaymosMockInvoice;
  readonly selectedWebhookEvent: PaymosWebhookEventType;
  readonly simulatedWebhooks: readonly PaymosSimulatedWebhookRecord[];
  readonly lastVerification: WebhookVerificationResult | null;
  readonly lastError: string | null;
}

export type PaymosPanelAction =
  | { readonly type: "SET_TAB"; readonly tab: PaymosPanelTab }
  | { readonly type: "UPDATE_CONFIG"; readonly patch: Partial<PaymosStoryConfig> }
  | { readonly type: "SYNC_FROM_PREVIEW"; readonly config: PaymosStoryParameters }
  | { readonly type: "SELECT_WEBHOOK_EVENT"; readonly eventType: PaymosWebhookEventType }
  | { readonly type: "RECORD_SIMULATED_WEBHOOK"; readonly record: PaymosSimulatedWebhookRecord }
  | { readonly type: "RECORD_VERIFICATION"; readonly result: WebhookVerificationResult }
  | { readonly type: "SET_ERROR"; readonly message: string | null }
  | { readonly type: "RESET"; readonly initialConfig?: PaymosStoryParameters };

export interface SimulateWebhookCallOptions {
  eventType?: PaymosWebhookEventType;
  /** Optional local Sandbox test secret. If omitted, uses the controller's ephemeral in-memory secret. */
  secret?: string;
  /** Optional secondary secret to emit a dual-`v1=` rotation header (`t=...,v1=...,v1=...`). */
  secondarySecret?: string;
  timestamp?: number;
  invoiceOverrides?: CreateMockInvoiceOverrides;
}

export interface VerifyWebhookCallOptions {
  signatureHeader: string;
  rawBody: string;
  secret?: string;
  /** When `true`, verifies offline against the controller's active in-memory Sandbox session secret without exposing it. */
  useSessionSecret?: boolean;
  previousSecret?: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}

export interface PaymosPanelControllerOptions {
  channel?: StorybookChannelLike | null;
  initialConfig?: PaymosStoryConfig;
  clock?: () => number;
}

export interface PaymosPanelController {
  getState(): PaymosPanelState;
  subscribe(listener: (state: PaymosPanelState) => void): () => void;
  setTab(tab: PaymosPanelTab): PaymosPanelState;
  updateConfig(patch: Partial<PaymosStoryConfig>): PaymosPanelState;
  selectWebhookEvent(eventType: PaymosWebhookEventType): PaymosPanelState;
  /** Returns a redacted display mask (e.g. `whsec_test_••••••`) — never returns the raw secret. */
  getSecretPreviewMask(): string;
  /** Updates the in-memory session secret (never persisted to storage). */
  setSessionSecret(secret: string): void;
  /** Rotates the in-memory ephemeral Sandbox test secret. */
  rotateEphemeralSecret(): void;
  simulateWebhook(options?: SimulateWebhookCallOptions): Promise<PaymosSimulatedWebhookRecord>;
  verifyWebhook(options: VerifyWebhookCallOptions): Promise<WebhookVerificationResult>;
  reset(): PaymosPanelState;
  requestPreviewSync(): void;
  dispose(): void;
}

/**
 * Formats a decimal fee-rate string (e.g. `"0.01"`, `"0.007"`, `"0.003"`) into an exact percentage string
 * (`"1%"`, `"0.7%"`, `"0.3%"`) without IEEE-754 floating-point drift.
 */
export function formatFeeRatePercent(feeRate: string): string {
  const trimmed = feeRate.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    return `${trimmed}%`;
  }
  const dot = trimmed.indexOf(".");
  const intPart = dot === -1 ? trimmed : trimmed.slice(0, dot);
  const fracPart = dot === -1 ? "" : trimmed.slice(dot + 1);
  const combined = `${intPart}${fracPart}`.replace(/^0+/, "") || "0";
  const scale = fracPart.length;

  if (scale <= 2) {
    const shifted = BigInt(combined) * 10n ** BigInt(2 - scale);
    return `${shifted.toString()}%`;
  }

  const newScale = scale - 2;
  const padded = combined.padStart(newScale + 1, "0");
  const whole = padded.slice(0, padded.length - newScale);
  const frac = padded.slice(padded.length - newScale).replace(/0+$/, "");
  return frac === "" ? `${whole}%` : `${whole}.${frac}%`;
}

/**
 * Parses a tolerance text input cleanly: empty/blank defaults to `300` (never `0`),
 * valid non-negative integer digits parse to number, anything else yields `NaN`.
 */
export function parseToleranceInput(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  }
  if (!/^\d+$/.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

function buildInvoiceFromParams(config: PaymosStoryParameters): PaymosMockInvoice {
  return createMockInvoice({
    id: config.invoiceId,
    projectId: config.projectId,
    externalOrderId: config.externalOrderId,
    status: config.status,
    token: config.token,
    network: config.network,
    amount: config.amount,
    currency: config.currency,
    feeRate: config.feeRate,
    customerFeePercent: config.customerFeePercent,
    paidLate: config.paidLate,
  });
}

export function createInitialPanelState(initialConfig?: PaymosStoryConfig): PaymosPanelState {
  const config = buildPaymosStoryParameters(initialConfig);
  const invoice = buildInvoiceFromParams(config);
  return Object.freeze({
    activeTab: "invoice",
    config,
    invoice,
    selectedWebhookEvent: "invoice.paid",
    simulatedWebhooks: Object.freeze([]),
    lastVerification: null,
    lastError: null,
  });
}

export function paymosPanelReducer(
  state: PaymosPanelState,
  action: PaymosPanelAction,
): PaymosPanelState {
  switch (action.type) {
    case "SET_TAB":
      return Object.freeze({
        ...state,
        activeTab: action.tab,
        lastError: null,
      });

    case "UPDATE_CONFIG": {
      try {
        const rawToken = action.patch.token ?? state.config.token;
        const normalizedToken =
          typeof rawToken === "string" ? normalizePaymosToken(rawToken) : null;
        if (normalizedToken === null) {
          throw new TypeError(`Unsupported Paymos token "${String(rawToken)}".`);
        }

        let nextNetwork: PaymosNetwork | undefined;
        if (action.patch.network !== undefined) {
          const normalized = normalizePaymosNetwork(action.patch.network);
          if (normalized === null) {
            throw new TypeError(`Unsupported Paymos network "${String(action.patch.network)}".`);
          }
          nextNetwork = normalized;
        } else if (isSupportedTokenNetworkPair(normalizedToken, state.config.network)) {
          nextNetwork = state.config.network;
        } else {
          nextNetwork = getSupportedNetworksForToken(normalizedToken)[0];
        }

        const nextStatus = action.patch.status ?? state.config.status;
        const nextPaidLate =
          nextStatus === "expired" || nextStatus === "underpaid"
            ? (action.patch.paidLate ?? state.config.paidLate)
            : false;

        const nextCurrency =
          action.patch.currency !== undefined
            ? action.patch.currency
            : action.patch.token !== undefined && state.config.currency === state.config.token
              ? normalizedToken
              : state.config.currency;

        const nextConfig = buildPaymosStoryParameters({
          ...state.config,
          ...action.patch,
          token: normalizedToken,
          network: nextNetwork,
          currency: nextCurrency,
          status: nextStatus,
          paidLate: nextPaidLate,
        });
        return Object.freeze({
          ...state,
          config: nextConfig,
          invoice: buildInvoiceFromParams(nextConfig),
          lastError: null,
        });
      } catch (error) {
        const message =
          error instanceof Error ? redactSecrets(error.message) : "Invalid Paymos configuration.";
        return Object.freeze({
          ...state,
          lastError: message,
        });
      }
    }

    case "SYNC_FROM_PREVIEW": {
      const invoice = buildInvoiceFromParams(action.config);
      return Object.freeze({
        ...state,
        config: action.config,
        invoice,
        lastError: null,
      });
    }

    case "SELECT_WEBHOOK_EVENT":
      return Object.freeze({
        ...state,
        selectedWebhookEvent: action.eventType,
        lastError: null,
      });

    case "RECORD_SIMULATED_WEBHOOK":
      return Object.freeze({
        ...state,
        simulatedWebhooks: Object.freeze(
          [action.record, ...state.simulatedWebhooks].slice(0, MAX_PANEL_WEBHOOK_LOG),
        ),
        lastError: null,
      });

    case "RECORD_VERIFICATION":
      return Object.freeze({
        ...state,
        lastVerification: action.result,
        lastError: null,
      });

    case "SET_ERROR":
      return Object.freeze({
        ...state,
        lastError: action.message === null ? null : redactSecrets(action.message),
      });

    case "RESET": {
      const config = action.initialConfig ?? buildPaymosStoryParameters();
      return Object.freeze({
        ...state,
        config,
        invoice: buildInvoiceFromParams(config),
        simulatedWebhooks: Object.freeze([]),
        lastVerification: null,
        lastError: null,
      });
    }
  }
}

function removeChannelListener(
  channel: StorybookChannelLike,
  eventName: string,
  listener: (...args: unknown[]) => void,
): void {
  if (typeof channel.off === "function") {
    channel.off(eventName, listener);
  } else if (typeof channel.removeListener === "function") {
    channel.removeListener(eventName, listener);
  }
}

/**
 * Stateful, channel-connected controller backing the Paymos Storybook Manager Panel.
 * Keeps ephemeral Sandbox signing secrets strictly in memory — never in persisted storage,
 * never in panel state snapshots, and never emitted over the Storybook channel.
 */
export function createPaymosPanelController(
  options: PaymosPanelControllerOptions = {},
): PaymosPanelController {
  const channel = options.channel ?? null;
  const clock = options.clock ?? Date.now;
  const baselineConfig = buildPaymosStoryParameters(options.initialConfig);
  let state = createInitialPanelState(baselineConfig);
  let sessionSecret = generateEphemeralTestSecret();
  const subscribers = new Set<(next: PaymosPanelState) => void>();

  const dispatch = (action: PaymosPanelAction): PaymosPanelState => {
    state = paymosPanelReducer(state, action);
    for (const listener of subscribers) {
      listener(state);
    }
    return state;
  };

  const onStateSync = (rawPayload: unknown) => {
    if (rawPayload === null || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
      return;
    }
    const payload = rawPayload as { config?: unknown };
    if (payload.config && typeof payload.config === "object" && !Array.isArray(payload.config)) {
      try {
        const syncedConfig = buildPaymosStoryParameters(payload.config as PaymosStoryConfig);
        dispatch({ type: "SYNC_FROM_PREVIEW", config: syncedConfig });
      } catch {
        // Ignore invalid sync payloads.
      }
    }
  };

  if (channel) {
    channel.on(EVENTS.STATE_SYNC, onStateSync);
  }

  let disposed = false;

  return {
    getState() {
      return state;
    },

    subscribe(listener) {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },

    setTab(tab) {
      return dispatch({ type: "SET_TAB", tab });
    },

    updateConfig(patch) {
      const next = dispatch({ type: "UPDATE_CONFIG", patch });
      if (next.lastError === null && channel) {
        channel.emit(EVENTS.STATE_UPDATED, next.config);
      }
      return next;
    },

    selectWebhookEvent(eventType) {
      return dispatch({ type: "SELECT_WEBHOOK_EVENT", eventType });
    },

    getSecretPreviewMask() {
      if (!sessionSecret) {
        return "[empty]";
      }
      const prefix = sessionSecret.startsWith("whsec_test_") ? "whsec_test_" : "secret_";
      return `${prefix}••••••`;
    },

    setSessionSecret(secret) {
      sessionSecret = typeof secret === "string" ? secret : "";
    },

    rotateEphemeralSecret() {
      sessionSecret = generateEphemeralTestSecret();
    },

    async simulateWebhook(callOptions = {}) {
      const eventType = callOptions.eventType ?? state.selectedWebhookEvent;
      const nowMs = clock();
      const timestamp = callOptions.timestamp ?? Math.floor(nowMs / 1000);
      const signingSecret = callOptions.secret ?? sessionSecret;

      try {
        const invoiceOverrides: CreateMockInvoiceOverrides = {
          id: state.config.invoiceId,
          projectId: state.config.projectId,
          externalOrderId: state.config.externalOrderId,
          token: state.config.token,
          network: state.config.network,
          amount: state.config.amount,
          currency: state.config.currency,
          feeRate: state.config.feeRate,
          customerFeePercent: state.config.customerFeePercent,
          ...callOptions.invoiceOverrides,
        };

        const event: PaymosMockWebhookEvent = createMockWebhookEvent(eventType, {
          occurredAt: timestamp,
          invoice: invoiceOverrides,
        });
        const rawBody = JSON.stringify(event);
        const signed = await signWebhookHeader({
          secret: signingSecret,
          rawBody,
          timestamp,
          ...(callOptions.secondarySecret !== undefined
            ? { secondarySecret: callOptions.secondarySecret }
            : {}),
        });

        const record: PaymosSimulatedWebhookRecord = Object.freeze({
          webhookId: event.event_id,
          eventType: event.event_type,
          timestamp: signed.timestamp,
          signatureHeader: signed.header,
          rawBody,
          event,
          receivedAt: nowMs,
        });

        dispatch({ type: "RECORD_SIMULATED_WEBHOOK", record });
        if (channel) {
          channel.emit(EVENTS.SIMULATE_WEBHOOK, record);
        }
        return record;
      } catch (error) {
        const safeMessage =
          error instanceof Error
            ? redactSecrets(error.message, [signingSecret, callOptions.secondarySecret ?? ""])
            : "Failed to simulate webhook.";
        dispatch({ type: "SET_ERROR", message: safeMessage });
        throw new Error(safeMessage);
      }
    },

    async verifyWebhook(callOptions) {
      const effectiveSecret = callOptions.useSessionSecret ? sessionSecret : callOptions.secret;
      const result = await verifyWebhookSignature({
        secret: effectiveSecret,
        previousSecret: callOptions.previousSecret,
        signatureHeader: callOptions.signatureHeader,
        rawBody: callOptions.rawBody,
        toleranceSeconds: callOptions.toleranceSeconds,
        nowSeconds: callOptions.nowSeconds ?? Math.floor(clock() / 1000),
      });
      dispatch({ type: "RECORD_VERIFICATION", result });
      if (channel) {
        channel.emit(EVENTS.VERIFY_WEBHOOK, result);
      }
      return result;
    },

    reset() {
      dispatch({ type: "RESET", initialConfig: baselineConfig });
      if (channel) {
        channel.emit(EVENTS.RESET);
      }
      return state;
    },

    requestPreviewSync() {
      if (channel) {
        channel.emit(EVENTS.REQUEST_STATE);
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (channel) {
        removeChannelListener(channel, EVENTS.STATE_SYNC, onStateSync);
      }
      subscribers.clear();
      sessionSecret = "";
    },
  };
}

/** Minimal React interface resolved from Storybook's Manager runtime (React 18 or 19). */
export interface ReactRuntimeLike {
  createElement(type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]): unknown;
  useState<T>(initialState: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void];
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
}

const STYLES = {
  root: {
    fontFamily:
      'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    fontSize: "13px",
    lineHeight: 1.5,
    padding: "12px 16px",
    color: "inherit",
    boxSizing: "border-box",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    marginBottom: "12px",
    flexWrap: "wrap",
  },
  badge: {
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
    border: "1px solid currentColor",
    opacity: 0.85,
  },
  tabs: {
    display: "flex",
    gap: "6px",
    marginBottom: "12px",
    borderBottom: "1px solid rgba(128,128,128,0.25)",
    paddingBottom: "8px",
  },
  tabButton: (active: boolean) => ({
    padding: "5px 10px",
    borderRadius: "6px",
    border: "1px solid rgba(128,128,128,0.35)",
    background: active ? "rgba(37, 99, 235, 0.14)" : "transparent",
    fontWeight: active ? 600 : 400,
    cursor: "pointer",
    color: "inherit",
    fontSize: "12px",
  }),
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
    gap: "10px",
    marginBottom: "12px",
  },
  field: {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
  },
  label: {
    fontSize: "11px",
    fontWeight: 600,
    opacity: 0.8,
  },
  input: {
    padding: "6px 8px",
    borderRadius: "6px",
    border: "1px solid rgba(128,128,128,0.35)",
    background: "transparent",
    color: "inherit",
    fontSize: "12px",
  },
  textarea: {
    padding: "6px 8px",
    borderRadius: "6px",
    border: "1px solid rgba(128,128,128,0.35)",
    background: "transparent",
    color: "inherit",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: "12px",
    minHeight: "88px",
    width: "100%",
    boxSizing: "border-box",
  },
  button: {
    padding: "6px 12px",
    borderRadius: "6px",
    border: "1px solid rgba(128,128,128,0.4)",
    background: "rgba(37, 99, 235, 0.14)",
    color: "inherit",
    fontWeight: 600,
    cursor: "pointer",
    fontSize: "12px",
  },
  codeBox: {
    padding: "8px 10px",
    borderRadius: "6px",
    border: "1px solid rgba(128,128,128,0.25)",
    background: "rgba(128,128,128,0.08)",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: "11px",
    overflowX: "auto",
    whiteSpace: "pre-wrap",
    wordBreak: "break-all",
  },
  noteBox: {
    fontSize: "11px",
    opacity: 0.78,
  },
  errorBox: {
    padding: "8px 10px",
    borderRadius: "6px",
    border: "1px solid #dc2626",
    color: "#dc2626",
    marginBottom: "10px",
    fontSize: "12px",
  },
  verdictBox: (valid: boolean) => ({
    padding: "10px 12px",
    borderRadius: "6px",
    border: `1px solid ${valid ? "#16a34a" : "#dc2626"}`,
    marginTop: "10px",
    fontSize: "12px",
  }),
};

/**
 * Builds a zero-JSX React component for the Storybook Manager Paymos panel.
 */
export function createPaymosPanelComponent(
  react: ReactRuntimeLike,
  controller: PaymosPanelController,
): (props: { active?: boolean }) => unknown {
  const h = react.createElement;

  return function PaymosAddonPanel(props: { active?: boolean }): unknown {
    const [panelState, setPanelState] = react.useState<PaymosPanelState>(() =>
      controller.getState(),
    );
    const [amountDraft, setAmountDraft] = react.useState<string>(
      () => controller.getState().config.amount,
    );
    const [simSecret, setSimSecret] = react.useState<string>("");
    const [simSecondarySecret, setSimSecondarySecret] = react.useState<string>("");
    const [verifyHeader, setVerifyHeader] = react.useState<string>("");
    const [verifyBody, setVerifyBody] = react.useState<string>("");
    const [verifySecret, setVerifySecret] = react.useState<string>("");
    const [verifyUseSessionSecret, setVerifyUseSessionSecret] = react.useState<boolean>(false);
    const [verifyTolerance, setVerifyTolerance] = react.useState<string>("300");

    react.useEffect(() => {
      const unsubscribe = controller.subscribe(setPanelState);
      controller.requestPreviewSync();
      return unsubscribe;
    }, []);

    react.useEffect(() => {
      setAmountDraft(panelState.config.amount);
    }, [panelState.config]);

    if (!props.active) {
      return null;
    }

    const handleReset = () => {
      setSimSecret("");
      setSimSecondarySecret("");
      setVerifyHeader("");
      setVerifyBody("");
      setVerifySecret("");
      setVerifyUseSessionSecret(false);
      setVerifyTolerance(String(DEFAULT_WEBHOOK_TOLERANCE_SECONDS));
      const resetState = controller.reset();
      setAmountDraft(resetState.config.amount);
    };

    const supportedNetworks = getSupportedNetworksForToken(panelState.config.token);
    const assetCategoryLabel =
      getPaymosAssetCategory(panelState.config.token) === "gold_backed"
        ? "Gold-backed asset (XAUT)"
        : "Stablecoin";

    const headerBar = h(
      "div",
      { style: STYLES.header },
      h(
        "div",
        { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
        h("strong", null, "Paymos Sandbox"),
        h("span", { style: STYLES.badge }, assetCategoryLabel),
        h(
          "span",
          { style: STYLES.badge },
          `${panelState.invoice.token} / ${panelState.invoice.network}`,
        ),
      ),
      h(
        "button",
        {
          type: "button",
          style: STYLES.button,
          onClick: handleReset,
        },
        "Reset",
      ),
    );

    const tabsBar = h(
      "div",
      { style: STYLES.tabs, role: "tablist", "aria-label": "Paymos Panel Sections" },
      h(
        "button",
        {
          type: "button",
          role: "tab",
          "aria-selected": panelState.activeTab === "invoice",
          style: STYLES.tabButton(panelState.activeTab === "invoice"),
          onClick: () => controller.setTab("invoice"),
        },
        "Invoice State",
      ),
      h(
        "button",
        {
          type: "button",
          role: "tab",
          "aria-selected": panelState.activeTab === "webhook",
          style: STYLES.tabButton(panelState.activeTab === "webhook"),
          onClick: () => controller.setTab("webhook"),
        },
        `Webhook Simulator (${panelState.simulatedWebhooks.length})`,
      ),
      h(
        "button",
        {
          type: "button",
          role: "tab",
          "aria-selected": panelState.activeTab === "verify",
          style: STYLES.tabButton(panelState.activeTab === "verify"),
          onClick: () => controller.setTab("verify"),
        },
        "Offline Verifier",
      ),
    );

    const errorBanner = panelState.lastError
      ? h("div", { role: "alert", style: STYLES.errorBox }, panelState.lastError)
      : null;

    let body: unknown = null;

    if (panelState.activeTab === "invoice") {
      const canMarkPaidLate =
        panelState.config.status === "expired" || panelState.config.status === "underpaid";

      body = h(
        "div",
        null,
        h(
          "div",
          { style: STYLES.grid },
          h(
            "label",
            { style: STYLES.field },
            h("span", { style: STYLES.label }, "Invoice Status"),
            h(
              "select",
              {
                "aria-label": "Invoice Status",
                style: STYLES.input,
                value: panelState.config.status,
                onChange: (event: { target: { value: string } }) =>
                  controller.updateConfig({ status: event.target.value as PaymosInvoiceStatus }),
              },
              ...PAYMOS_INVOICE_STATUSES.map((status) =>
                h("option", { key: status, value: status }, status),
              ),
            ),
          ),
          h(
            "label",
            { style: STYLES.field },
            h("span", { style: STYLES.label }, "Asset"),
            h(
              "select",
              {
                "aria-label": "Asset",
                style: STYLES.input,
                value: panelState.config.token,
                onChange: (event: { target: { value: string } }) =>
                  controller.updateConfig({ token: event.target.value as PaymosToken }),
              },
              h(
                "optgroup",
                { label: "Stablecoins (4)" },
                ...PAYMOS_STABLECOINS.map((token) =>
                  h("option", { key: token, value: token }, token),
                ),
              ),
              h(
                "optgroup",
                { label: "Gold-backed asset (1)" },
                ...PAYMOS_GOLD_TOKENS.map((token) =>
                  h("option", { key: token, value: token }, `${token} (Gold-backed)`),
                ),
              ),
            ),
          ),
          h(
            "label",
            { style: STYLES.field },
            h("span", { style: STYLES.label }, "Deposit Network (13)"),
            h(
              "select",
              {
                "aria-label": "Deposit Network",
                style: STYLES.input,
                value: panelState.config.network,
                onChange: (event: { target: { value: string } }) =>
                  controller.updateConfig({ network: event.target.value as PaymosNetwork }),
              },
              ...PAYMOS_NETWORKS.map((network) => {
                const supported = supportedNetworks.includes(network);
                const meta = PAYMOS_NETWORK_METADATA[network];
                return h(
                  "option",
                  { key: network, value: network, disabled: !supported },
                  supported
                    ? meta.displayName
                    : `${meta.displayName} — unavailable for ${panelState.config.token}`,
                );
              }),
            ),
          ),
          h(
            "label",
            { style: STYLES.field },
            h("span", { style: STYLES.label }, "Amount"),
            h("input", {
              "aria-label": "Amount",
              type: "text",
              style: STYLES.input,
              value: amountDraft,
              onChange: (event: { target: { value: string } }) => {
                const next = event.target.value;
                setAmountDraft(next);
                if (isValidPositiveDecimal(next)) {
                  controller.updateConfig({ amount: next });
                }
              },
              onBlur: () => {
                if (!isValidPositiveDecimal(amountDraft)) {
                  controller.updateConfig({ amount: amountDraft });
                }
              },
              onKeyDown: (event: { key?: string }) => {
                if (event.key === "Enter" && !isValidPositiveDecimal(amountDraft)) {
                  controller.updateConfig({ amount: amountDraft });
                }
              },
            }),
          ),
        ),
        canMarkPaidLate
          ? h(
              "label",
              {
                style: {
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  marginBottom: "10px",
                  fontSize: "12px",
                },
              },
              h("input", {
                type: "checkbox",
                checked: panelState.config.paidLate,
                onChange: (event: { target: { checked: boolean } }) =>
                  controller.updateConfig({ paidLate: event.target.checked }),
              }),
              "Mark paid_late_at (note-only late credit on closed invoice)",
            )
          : null,
        h(
          "div",
          { style: STYLES.codeBox },
          [
            `invoice_id:      ${panelState.invoice.id}`,
            `status:          ${panelState.invoice.status}${panelState.invoice.paidLateAt ? " (+ paid_late_at)" : ""}`,
            `asset:           ${panelState.invoice.token} (${assetCategoryLabel})`,
            `network:         ${panelState.invoice.network}${!isPaymosWithdrawalNetwork(panelState.invoice.network) ? " [deposit-only]" : ""}`,
            `expected / paid: ${panelState.invoice.expectedAmount} / ${panelState.invoice.paidAmount}`,
            `fee (floored):   ${panelState.invoice.feeAmount} (${formatFeeRatePercent(panelState.invoice.feeRate)} rate) | net: ${panelState.invoice.netAmount}`,
            `deposit_address: ${panelState.invoice.depositAddress}`,
            `payment_url:     ${panelState.invoice.checkoutUrl}`,
          ].join("\n"),
        ),
      );
    } else if (panelState.activeTab === "webhook") {
      const latest = panelState.simulatedWebhooks[0] ?? null;

      body = h(
        "div",
        null,
        h(
          "div",
          { style: STYLES.grid },
          h(
            "label",
            { style: STYLES.field },
            h("span", { style: STYLES.label }, "Webhook Event (18)"),
            h(
              "select",
              {
                "aria-label": "Webhook Event",
                style: STYLES.input,
                value: panelState.selectedWebhookEvent,
                onChange: (event: { target: { value: string } }) =>
                  controller.selectWebhookEvent(event.target.value as PaymosWebhookEventType),
              },
              h(
                "optgroup",
                { label: "Invoice Events (9)" },
                ...PAYMOS_INVOICE_WEBHOOK_EVENTS.map((evt) =>
                  h("option", { key: evt, value: evt }, evt),
                ),
              ),
              h(
                "optgroup",
                { label: "Withdrawal Events (6)" },
                ...PAYMOS_WITHDRAWAL_WEBHOOK_EVENTS.map((evt) =>
                  h("option", { key: evt, value: evt }, evt),
                ),
              ),
              h(
                "optgroup",
                { label: "Payment Channel Deposit Events (3)" },
                ...PAYMOS_PAYMENT_CHANNEL_WEBHOOK_EVENTS.map((evt) =>
                  h("option", { key: evt, value: evt }, evt),
                ),
              ),
            ),
          ),
          h(
            "label",
            { style: STYLES.field },
            h(
              "span",
              { style: STYLES.label },
              `Local Test Secret (blank = ephemeral ${controller.getSecretPreviewMask()})`,
            ),
            h("input", {
              "aria-label": "Local Test Secret",
              type: "password",
              autoComplete: "off",
              placeholder: "Leave empty for ephemeral in-memory Sandbox secret",
              style: STYLES.input,
              value: simSecret,
              onChange: (event: { target: { value: string } }) => setSimSecret(event.target.value),
            }),
          ),
          h(
            "label",
            { style: STYLES.field },
            h("span", { style: STYLES.label }, "Secondary Secret (optional 24h rotation v1)"),
            h("input", {
              "aria-label": "Secondary Secret",
              type: "password",
              autoComplete: "off",
              placeholder: "Optional previous secret for dual-v1 header",
              style: STYLES.input,
              value: simSecondarySecret,
              onChange: (event: { target: { value: string } }) =>
                setSimSecondarySecret(event.target.value),
            }),
          ),
        ),
        h(
          "div",
          { style: { display: "flex", gap: "8px", marginBottom: "12px", flexWrap: "wrap" } },
          h(
            "button",
            {
              type: "button",
              style: STYLES.button,
              onClick: () => {
                const usingEphemeral = simSecret === "";
                void controller
                  .simulateWebhook({
                    eventType: panelState.selectedWebhookEvent,
                    ...(!usingEphemeral ? { secret: simSecret } : {}),
                    ...(simSecondarySecret !== "" ? { secondarySecret: simSecondarySecret } : {}),
                  })
                  .then((record) => {
                    setVerifyHeader(record.signatureHeader);
                    setVerifyBody(record.rawBody);
                    setVerifyUseSessionSecret(usingEphemeral);
                  })
                  .catch(() => {
                    // Error recorded safely in controller state.
                  });
              },
            },
            "Emit Signed Webhook",
          ),
        ),
        latest
          ? h(
              "div",
              { style: { display: "flex", flexDirection: "column", gap: "8px" } },
              h(
                "div",
                { style: STYLES.codeBox },
                `${PAYMOS_WEBHOOK_SIGNATURE_HEADER}: ${latest.signatureHeader}`,
              ),
              h("div", { style: STYLES.codeBox }, JSON.stringify(latest.event, null, 2)),
            )
          : h(
              "div",
              { style: STYLES.noteBox },
              "No simulated webhooks emitted yet. Ephemeral secrets stay strictly in memory (never persisted or sent to stories). Enter a custom Sandbox test secret if you also want to verify the header externally.",
            ),
      );
    } else {
      const verdict = panelState.lastVerification;

      body = h(
        "div",
        { style: { display: "flex", flexDirection: "column", gap: "10px" } },
        h(
          "div",
          { style: STYLES.noteBox },
          "Verify any X-Webhook-Signature header offline. For webhooks simulated with the ephemeral in-memory secret, check the session-secret option below; for external headers, enter a custom local Sandbox secret.",
        ),
        h(
          "label",
          { style: STYLES.field },
          h("span", { style: STYLES.label }, `${PAYMOS_WEBHOOK_SIGNATURE_HEADER} Header`),
          h("input", {
            "aria-label": "Webhook Signature Header",
            type: "text",
            placeholder: "t=1760000060,v1=...",
            style: STYLES.input,
            value: verifyHeader,
            onChange: (event: { target: { value: string } }) => setVerifyHeader(event.target.value),
          }),
        ),
        h(
          "label",
          { style: STYLES.field },
          h("span", { style: STYLES.label }, "Raw JSON Body (exact bytes)"),
          h("textarea", {
            "aria-label": "Raw JSON Body",
            placeholder: '{"event_id":"evt_...","event_type":"invoice.paid",...}',
            style: STYLES.textarea,
            value: verifyBody,
            onChange: (event: { target: { value: string } }) => setVerifyBody(event.target.value),
          }),
        ),
        h(
          "label",
          {
            style: {
              display: "flex",
              alignItems: "center",
              gap: "6px",
              fontSize: "12px",
            },
          },
          h("input", {
            type: "checkbox",
            "aria-label": "Use active in-memory Sandbox session secret",
            checked: verifyUseSessionSecret,
            onChange: (event: { target: { checked: boolean } }) =>
              setVerifyUseSessionSecret(event.target.checked),
          }),
          `Use active in-memory Sandbox session secret (${controller.getSecretPreviewMask()})`,
        ),
        h(
          "div",
          { style: STYLES.grid },
          h(
            "label",
            { style: STYLES.field },
            h("span", { style: STYLES.label }, "Custom Signing Secret (offline only, never logged)"),
            h("input", {
              "aria-label": "Verification Secret",
              type: "password",
              autoComplete: "off",
              disabled: verifyUseSessionSecret,
              placeholder: verifyUseSessionSecret
                ? "Using in-memory session secret"
                : "Enter local Sandbox test secret",
              style: STYLES.input,
              value: verifySecret,
              onChange: (event: { target: { value: string } }) =>
                setVerifySecret(event.target.value),
            }),
          ),
          h(
            "label",
            { style: STYLES.field },
            h("span", { style: STYLES.label }, "Tolerance Seconds (blank = 300)"),
            h("input", {
              "aria-label": "Tolerance Seconds",
              type: "text",
              style: STYLES.input,
              value: verifyTolerance,
              onChange: (event: { target: { value: string } }) =>
                setVerifyTolerance(event.target.value),
            }),
          ),
        ),
        h(
          "div",
          null,
          h(
            "button",
            {
              type: "button",
              style: STYLES.button,
              onClick: () => {
                const parsedTolerance = parseToleranceInput(verifyTolerance);
                void controller.verifyWebhook({
                  signatureHeader: verifyHeader,
                  rawBody: verifyBody,
                  secret: verifySecret,
                  useSessionSecret: verifyUseSessionSecret,
                  toleranceSeconds: parsedTolerance,
                });
              },
            },
            "Verify Signature Offline",
          ),
        ),
        verdict
          ? h(
              "div",
              { role: "status", style: STYLES.verdictBox(verdict.valid) },
              verdict.valid
                ? `Valid signature (matched v1 #${verdict.matchedIndex + 1} of ${verdict.signatureCount}, timestamp=${verdict.timestamp}, age=${verdict.ageSeconds}s, skew=${verdict.skewSeconds}s).`
                : `Invalid signature (${verdict.reason}): ${verdict.message}${verdict.ageSeconds !== undefined ? ` [age=${verdict.ageSeconds}s]` : ""}`,
            )
          : null,
      );
    }

    return h(
      "div",
      { style: STYLES.root, "data-testid": "paymos-storybook-panel" },
      headerBar,
      tabsBar,
      errorBanner,
      body,
    );
  };
}
