import {
  EVENTS,
  isPaymosInvoiceStatus,
  isPaymosWebhookEvent,
  PARAM_KEY,
  type PaymosWebhookEventType,
} from "./constants.js";
import {
  buildPaymosStoryParameters,
  createMockInvoice,
  type PaymosMockInvoice,
  type PaymosMockWebhookEvent,
  type PaymosProblemDetails,
  type PaymosProblemErrorItem,
  type PaymosStoryConfig,
  type PaymosStoryParameters,
} from "./mock.js";

const MAX_WEBHOOK_LOG_ENTRIES = 50;
const MAX_SANITIZE_DEPTH = 12;
const GLOBAL_STATE_KEY = "__PAYMOS_STORYBOOK_STATE__";
const PREVIEW_RUNTIME_SYMBOL = Symbol.for("paymos.storybook.preview.runtime");
const FORCE_RE_RENDER_EVENT = "forceReRender";
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SENSITIVE_KEY_RE = /secret|token|password|authorization/i;

export interface StorybookChannelLike {
  on(eventName: string, listener: (...args: unknown[]) => void): void;
  off?(eventName: string, listener: (...args: unknown[]) => void): void;
  removeListener?(eventName: string, listener: (...args: unknown[]) => void): void;
  emit(eventName: string, ...args: unknown[]): void;
}

export interface StoryContextLike {
  readonly id?: string;
  readonly parameters?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export type StoryFnLike<TResult = unknown> = (context?: StoryContextLike) => TResult;

export interface PaymosSimulatedWebhookRecord {
  readonly webhookId: string;
  readonly eventType: PaymosWebhookEventType;
  readonly timestamp: number;
  readonly signatureHeader: string;
  readonly rawBody: string;
  readonly event: PaymosMockWebhookEvent;
  readonly receivedAt: number;
}

export interface PaymosPreviewState {
  readonly storyId: string | null;
  readonly config: PaymosStoryParameters;
  readonly invoice: PaymosMockInvoice;
  readonly problem: PaymosProblemDetails | null;
  readonly webhookEvents: readonly PaymosSimulatedWebhookRecord[];
  readonly lastEventType: PaymosWebhookEventType | null;
  readonly updatedAt: number;
}

export type PaymosStateListener = (state: PaymosPreviewState) => void;

export interface CreatePaymosDecoratorOptions {
  channel?: StorybookChannelLike | null;
  clock?: () => number;
}

declare global {
  interface Window {
    __PAYMOS_STORYBOOK_STATE__?: PaymosPreviewState;
  }
}

interface PreviewReactSyncStoreLike {
  useSyncExternalStore?<T>(
    subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => T,
    getServerSnapshot?: () => T,
  ): T;
}

interface PaymosPreviewRuntime {
  initialStoryConfig: PaymosStoryParameters;
  currentStoryId: string | null;
  decoratedOnce: boolean;
  currentState: PaymosPreviewState;
  activeChannel: StorybookChannelLike | null;
  detachActiveChannel: (() => void) | null;
  readonly listeners: Set<PaymosStateListener>;
}

interface GlobalStorybookPreviewHost {
  __STORYBOOK_MODULE_PREVIEW_API__?: {
    addons?: {
      getChannel?: () => StorybookChannelLike | undefined;
    };
  };
  __STORYBOOK_ADDONS_CHANNEL__?: StorybookChannelLike;
  __PAYMOS_STORYBOOK_STATE__?: PaymosPreviewState;
  __REACT__?: PreviewReactSyncStoreLike;
  React?: PreviewReactSyncStoreLike;
  document?: Document;
  [PREVIEW_RUNTIME_SYMBOL]?: PaymosPreviewRuntime;
}

function getGlobalHost(): GlobalStorybookPreviewHost {
  return globalThis as unknown as GlobalStorybookPreviewHost;
}

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) {
    return value;
  }
  const obj = value as unknown as object;
  if (seen.has(obj)) {
    return value;
  }
  seen.add(obj);
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      deepFreeze(obj[i], seen);
    }
  } else {
    for (const key of Object.keys(obj)) {
      deepFreeze((obj as Record<string, unknown>)[key], seen);
    }
  }
  return Object.freeze(value);
}

function sanitizeStructuredValue(value: unknown, depth = 0): unknown {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (depth >= MAX_SANITIZE_DEPTH || typeof value !== "object") {
    return undefined;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const cleaned = sanitizeStructuredValue(value[i], depth + 1);
      if (cleaned !== undefined) {
        out.push(cleaned);
      }
    }
    return out;
  }
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_KEYS.has(key) || SENSITIVE_KEY_RE.test(key)) {
      continue;
    }
    const cleaned = sanitizeStructuredValue(record[key], depth + 1);
    if (cleaned !== undefined) {
      out[key] = cleaned;
    }
  }
  return out;
}

function sanitizeProblemDetails(raw: unknown): PaymosProblemDetails | null {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (
    typeof record.type !== "string" ||
    typeof record.title !== "string" ||
    typeof record.status !== "number" ||
    !Number.isInteger(record.status) ||
    typeof record.detail !== "string" ||
    typeof record.code !== "string"
  ) {
    return null;
  }

  let errors: PaymosProblemErrorItem[] | undefined;
  if (Array.isArray(record.errors)) {
    errors = [];
    for (const item of record.errors) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
      const errRec = item as Record<string, unknown>;
      if (typeof errRec.code === "string" && typeof errRec.message === "string") {
        errors.push({
          code: errRec.code,
          message: errRec.message,
          ...(typeof errRec.field === "string" || errRec.field === null
            ? { field: errRec.field }
            : {}),
        });
      }
    }
  }

  return {
    type: record.type,
    title: record.title,
    status: record.status,
    detail: record.detail,
    code: record.code,
    ...(typeof record.field === "string" || record.field === null ? { field: record.field } : {}),
    ...(errors !== undefined ? { errors } : {}),
    ...(typeof record.trace_id === "string" ? { trace_id: record.trace_id } : {}),
  };
}

function sanitizeWebhookEvent(
  raw: unknown,
  fallbackEventType: PaymosWebhookEventType,
  fallbackId: string,
  fallbackTimestamp: number,
): PaymosMockWebhookEvent | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const eventId =
    typeof record.event_id === "string" && record.event_id.trim() !== ""
      ? record.event_id
      : fallbackId;
  const eventType = isPaymosWebhookEvent(record.event_type) ? record.event_type : fallbackEventType;
  const occurredAt =
    typeof record.occurred_at === "number" && Number.isSafeInteger(record.occurred_at)
      ? record.occurred_at
      : fallbackTimestamp;
  const rawData =
    record.data !== null && typeof record.data === "object" && !Array.isArray(record.data)
      ? (sanitizeStructuredValue(record.data) as Record<string, unknown>)
      : {};

  return {
    event_id: eventId,
    event_type: eventType,
    version: 1,
    occurred_at: occurredAt,
    data: rawData,
  };
}

export function resolvePreviewChannel(
  explicit?: StorybookChannelLike | null,
): StorybookChannelLike | null {
  if (explicit) {
    return explicit;
  }
  const host = getGlobalHost();
  try {
    const fromApi = host.__STORYBOOK_MODULE_PREVIEW_API__?.addons?.getChannel?.();
    if (fromApi) {
      return fromApi;
    }
  } catch {
    // Preview API channel may not be initialized in standalone Node unit tests.
  }
  return host.__STORYBOOK_ADDONS_CHANNEL__ ?? null;
}

function buildStateFromConfig(
  config: PaymosStoryParameters,
  storyId: string | null,
  webhookEvents: readonly PaymosSimulatedWebhookRecord[],
  nowMs: number,
): PaymosPreviewState {
  const invoice = createMockInvoice({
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

  const lastEvent = webhookEvents.length > 0 ? webhookEvents[0]!.eventType : null;

  return deepFreeze({
    storyId,
    config,
    invoice,
    problem: sanitizeProblemDetails(config.problem),
    webhookEvents: [...webhookEvents],
    lastEventType: lastEvent,
    updatedAt: nowMs,
  });
}

function getPreviewRuntime(): PaymosPreviewRuntime {
  const host = getGlobalHost();
  let runtime = host[PREVIEW_RUNTIME_SYMBOL];
  if (!runtime) {
    const defaultConfig = buildPaymosStoryParameters();
    runtime = {
      initialStoryConfig: defaultConfig,
      currentStoryId: null,
      decoratedOnce: false,
      currentState: buildStateFromConfig(defaultConfig, null, [], Date.now()),
      activeChannel: null,
      detachActiveChannel: null,
      listeners: new Set<PaymosStateListener>(),
    };
    host[PREVIEW_RUNTIME_SYMBOL] = runtime;
  }
  return runtime;
}

function sanitizeIncomingConfig(raw: unknown): PaymosStoryConfig {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  const config: PaymosStoryConfig = {};
  if (typeof record.status === "string" && isPaymosInvoiceStatus(record.status)) {
    config.status = record.status;
  }
  if (typeof record.token === "string") {
    config.token = record.token as PaymosStoryConfig["token"];
  }
  if (typeof record.network === "string") {
    config.network = record.network;
  }
  if (typeof record.amount === "string") {
    config.amount = record.amount;
  }
  if (typeof record.currency === "string") {
    config.currency = record.currency;
  }
  if (typeof record.feeRate === "string") {
    config.feeRate = record.feeRate;
  }
  if (typeof record.customerFeePercent === "number") {
    config.customerFeePercent = record.customerFeePercent;
  }
  if (typeof record.paidLate === "boolean") {
    config.paidLate = record.paidLate;
  }
  if (typeof record.invoiceId === "string") {
    config.invoiceId = record.invoiceId;
  }
  if (typeof record.projectId === "string") {
    config.projectId = record.projectId;
  }
  if (typeof record.externalOrderId === "string") {
    config.externalOrderId = record.externalOrderId;
  }
  if (record.problem === null) {
    config.problem = null;
  } else if (typeof record.problem === "object" && !Array.isArray(record.problem)) {
    config.problem = sanitizeProblemDetails(record.problem);
  }
  if (typeof record.autoMountAttribute === "boolean") {
    config.autoMountAttribute = record.autoMountAttribute;
  }
  if (typeof record.exposeGlobalState === "boolean") {
    config.exposeGlobalState = record.exposeGlobalState;
  }
  return config;
}

function sanitizeSimulatedWebhookPayload(
  raw: unknown,
  nowMs: number,
): PaymosSimulatedWebhookRecord | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (
    typeof record.webhookId !== "string" ||
    record.webhookId.trim() === "" ||
    !isPaymosWebhookEvent(record.eventType) ||
    typeof record.timestamp !== "number" ||
    !Number.isSafeInteger(record.timestamp) ||
    typeof record.signatureHeader !== "string" ||
    typeof record.rawBody !== "string"
  ) {
    return null;
  }

  const sanitizedEvent = sanitizeWebhookEvent(
    record.event,
    record.eventType,
    record.webhookId,
    record.timestamp,
  );
  if (!sanitizedEvent) {
    return null;
  }

  // Re-serialize sanitized rawBody if original payload carried any stripped secret keys.
  const sanitizedRawBody =
    /["'](?:[^"']*(?:secret|token|password|authorization)[^"']*)["']\s*:/i.test(record.rawBody)
      ? JSON.stringify(sanitizedEvent)
      : record.rawBody;

  return deepFreeze({
    webhookId: record.webhookId,
    eventType: record.eventType,
    timestamp: record.timestamp,
    signatureHeader: record.signatureHeader,
    rawBody: sanitizedRawBody,
    event: sanitizedEvent,
    receivedAt: nowMs,
  });
}

function applyDomAttributes(target: Element | null | undefined, state: PaymosPreviewState): void {
  if (!target || typeof target.setAttribute !== "function") {
    return;
  }
  target.setAttribute("data-paymos-status", state.invoice.status);
  target.setAttribute("data-paymos-token", state.invoice.token);
  target.setAttribute("data-paymos-network", state.invoice.network);
  target.setAttribute("data-paymos-sandbox", "true");
  if (state.lastEventType) {
    target.setAttribute("data-paymos-last-event", state.lastEventType);
  } else if (typeof target.removeAttribute === "function") {
    target.removeAttribute("data-paymos-last-event");
  }
}

function clearDomAttributes(target: Element | null | undefined): void {
  if (!target || typeof target.removeAttribute !== "function") {
    return;
  }
  target.removeAttribute("data-paymos-status");
  target.removeAttribute("data-paymos-token");
  target.removeAttribute("data-paymos-network");
  target.removeAttribute("data-paymos-sandbox");
  target.removeAttribute("data-paymos-last-event");
}

function isElementLike(value: unknown): value is Element {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as { setAttribute?: unknown }).setAttribute === "function" &&
    typeof (value as { nodeType?: unknown }).nodeType === "number" &&
    (value as { nodeType: number }).nodeType === 1
  );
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

function syncSideEffects(state: PaymosPreviewState): void {
  const host = getGlobalHost();
  if (state.config.exposeGlobalState) {
    host[GLOBAL_STATE_KEY] = state;
  } else {
    delete host[GLOBAL_STATE_KEY];
  }
  if (state.config.autoMountAttribute) {
    applyDomAttributes(host.document?.documentElement, state);
  } else {
    clearDomAttributes(host.document?.documentElement);
  }
}

function commitState(
  nextState: PaymosPreviewState,
  options?: {
    broadcastChannel?: StorybookChannelLike | null;
    forceReRenderChannel?: StorybookChannelLike | null;
  },
): void {
  const runtime = getPreviewRuntime();
  runtime.currentState = nextState;
  syncSideEffects(nextState);
  for (const listener of runtime.listeners) {
    listener(nextState);
  }
  if (options?.broadcastChannel) {
    options.broadcastChannel.emit(EVENTS.STATE_SYNC, {
      storyId: nextState.storyId,
      config: nextState.config,
      invoice: nextState.invoice,
      lastEventType: nextState.lastEventType,
    });
  }
  if (options?.forceReRenderChannel) {
    options.forceReRenderChannel.emit(FORCE_RE_RENDER_EVENT);
  }
}

/**
 * Attaches Storybook channel listeners for the preview runtime and returns an idempotent disposer.
 * Automatically replaces any previously attached channel binding so listeners never leak.
 */
export function attachPaymosPreviewChannel(
  channel: StorybookChannelLike,
  clock: () => number = Date.now,
): () => void {
  const runtime = getPreviewRuntime();
  if (runtime.detachActiveChannel) {
    runtime.detachActiveChannel();
  }

  const onStateUpdated = (rawPayload: unknown) => {
    try {
      const merged = sanitizeIncomingConfig(rawPayload);
      const prevConfig = runtime.currentState.config;
      const syncedCurrency =
        merged.currency !== undefined
          ? merged.currency
          : merged.token !== undefined && prevConfig.currency === prevConfig.token
            ? merged.token
            : prevConfig.currency;

      const nextConfig = buildPaymosStoryParameters({
        ...prevConfig,
        ...merged,
        currency: syncedCurrency,
        ...(merged.token !== undefined && merged.network === undefined
          ? { network: undefined }
          : {}),
        ...(merged.status !== undefined &&
        merged.status !== "expired" &&
        merged.status !== "underpaid" &&
        merged.paidLate === undefined
          ? { paidLate: false }
          : {}),
      });
      const next = buildStateFromConfig(
        nextConfig,
        runtime.currentState.storyId,
        runtime.currentState.webhookEvents,
        clock(),
      );
      commitState(next, { forceReRenderChannel: channel });
    } catch {
      // Ignore invalid external channel payloads fail-closed.
    }
  };

  const onSimulateWebhook = (rawPayload: unknown) => {
    const nowMs = clock();
    const record = sanitizeSimulatedWebhookPayload(rawPayload, nowMs);
    if (!record) {
      return;
    }

    const updatedLog = [record, ...runtime.currentState.webhookEvents].slice(
      0,
      MAX_WEBHOOK_LOG_ENTRIES,
    );
    let nextConfig = runtime.currentState.config;

    if (record.eventType.startsWith("invoice.")) {
      const eventData = record.event.data as { status?: unknown; paid_late_at?: unknown };
      const eventStatus = isPaymosInvoiceStatus(eventData.status) ? eventData.status : undefined;
      const paidLate =
        record.eventType === "invoice.paid_late" || typeof eventData.paid_late_at === "number";
      try {
        nextConfig = buildPaymosStoryParameters({
          ...runtime.currentState.config,
          ...(eventStatus ? { status: eventStatus } : {}),
          paidLate:
            (eventStatus ?? runtime.currentState.config.status) === "expired" ||
            (eventStatus ?? runtime.currentState.config.status) === "underpaid"
              ? paidLate
              : false,
        });
      } catch {
        // Keep current config if event data doesn't map cleanly.
      }
    }

    const next = buildStateFromConfig(nextConfig, runtime.currentState.storyId, updatedLog, nowMs);
    commitState(next, { broadcastChannel: channel, forceReRenderChannel: channel });
  };

  const onReset = () => {
    const next = buildStateFromConfig(
      runtime.initialStoryConfig,
      runtime.currentState.storyId,
      [],
      clock(),
    );
    commitState(next, { broadcastChannel: channel, forceReRenderChannel: channel });
  };

  const onRequestState = () => {
    channel.emit(EVENTS.STATE_SYNC, {
      storyId: runtime.currentState.storyId,
      config: runtime.currentState.config,
      invoice: runtime.currentState.invoice,
      lastEventType: runtime.currentState.lastEventType,
    });
  };

  channel.on(EVENTS.STATE_UPDATED, onStateUpdated);
  channel.on(EVENTS.SIMULATE_WEBHOOK, onSimulateWebhook);
  channel.on(EVENTS.RESET, onReset);
  channel.on(EVENTS.REQUEST_STATE, onRequestState);

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    removeChannelListener(channel, EVENTS.STATE_UPDATED, onStateUpdated);
    removeChannelListener(channel, EVENTS.SIMULATE_WEBHOOK, onSimulateWebhook);
    removeChannelListener(channel, EVENTS.RESET, onReset);
    removeChannelListener(channel, EVENTS.REQUEST_STATE, onRequestState);
    if (runtime.activeChannel === channel) {
      runtime.activeChannel = null;
      runtime.detachActiveChannel = null;
    }
  };

  runtime.activeChannel = channel;
  runtime.detachActiveChannel = dispose;
  return dispose;
}

/**
 * Cleans up preview channel listeners, DOM attributes, and the shared preview runtime singleton.
 */
export function cleanupPaymosPreview(): void {
  const host = getGlobalHost();
  const runtime = host[PREVIEW_RUNTIME_SYMBOL];
  if (runtime?.detachActiveChannel) {
    runtime.detachActiveChannel();
  }
  clearDomAttributes(host.document?.documentElement);
  delete host[GLOBAL_STATE_KEY];
  if (runtime) {
    const defaultConfig = buildPaymosStoryParameters();
    runtime.initialStoryConfig = defaultConfig;
    runtime.currentStoryId = null;
    runtime.decoratedOnce = false;
    runtime.currentState = buildStateFromConfig(defaultConfig, null, [], Date.now());
    runtime.listeners.clear();
  }
}

/**
 * Returns the current deeply frozen Paymos Sandbox preview state snapshot imperatively.
 */
export function getPaymosState(): PaymosPreviewState {
  return getPreviewRuntime().currentState;
}

/**
 * Reactive state reader for Paymos Storybook stories:
 * - Inside a React component render (when React 18/19 `useSyncExternalStore` is available),
 *   subscribes reactively so live panel updates re-render the component immediately.
 * - Outside React (Vue, Angular, Svelte, HTML, Web Components, Node tests), returns the current snapshot.
 */
export function usePaymosState(): PaymosPreviewState {
  const host = getGlobalHost();
  const reactCandidate = host.__REACT__ ?? host.React;
  if (reactCandidate && typeof reactCandidate.useSyncExternalStore === "function") {
    try {
      return reactCandidate.useSyncExternalStore(
        subscribePaymosState,
        getPaymosState,
        getPaymosState,
      );
    } catch {
      // Called outside a React component render body; fall back cleanly to snapshot read.
    }
  }
  return getPaymosState();
}

/**
 * Subscribes to live Paymos preview state updates (invoice switcher or simulated webhooks).
 * Returns an unsubscribe function for framework cleanup / unmount hooks.
 */
export function subscribePaymosState(listener: PaymosStateListener): () => void {
  const runtime = getPreviewRuntime();
  runtime.listeners.add(listener);
  return () => {
    runtime.listeners.delete(listener);
  };
}

/**
 * Creates a framework-agnostic Storybook preview decorator (`withPaymos`).
 * Preserves live panel edits and webhook logs across re-renders of the same story ID,
 * and resets cleanly when navigating to a different story or receiving `EVENTS.RESET`.
 */
export function createPaymosDecorator(options: CreatePaymosDecoratorOptions = {}) {
  const clock = options.clock ?? Date.now;

  return function paymosDecorator<TResult = unknown>(
    storyFn: StoryFnLike<TResult>,
    context?: StoryContextLike,
  ): TResult {
    const runtime = getPreviewRuntime();
    const rawParam = context?.parameters?.[PARAM_KEY];
    const parsedConfig = buildPaymosStoryParameters(sanitizeIncomingConfig(rawParam));
    const storyId = typeof context?.id === "string" ? context.id : null;
    const channel = resolvePreviewChannel(options.channel);

    if (channel && runtime.activeChannel !== channel) {
      attachPaymosPreviewChannel(channel, clock);
    }

    const isSameStoryRerender =
      storyId !== null && runtime.decoratedOnce && runtime.currentStoryId === storyId;

    if (!isSameStoryRerender) {
      runtime.initialStoryConfig = parsedConfig;
      runtime.currentStoryId = storyId;
      runtime.decoratedOnce = true;
      const nextState = buildStateFromConfig(parsedConfig, storyId, [], clock());
      commitState(nextState, { broadcastChannel: channel });
    } else {
      syncSideEffects(runtime.currentState);
    }

    const rendered = storyFn(context);
    if (runtime.currentState.config.autoMountAttribute && isElementLike(rendered)) {
      applyDomAttributes(rendered, runtime.currentState);
    }
    return rendered;
  };
}

/** Default Storybook preview decorator for Paymos checkout and webhook stories. */
export const withPaymos = createPaymosDecorator();

/** Storybook previewAnnotations export (Storybook 8, 9, 10, 11). */
export const decorators = [withPaymos];

const preview = {
  decorators,
};

export default preview;
