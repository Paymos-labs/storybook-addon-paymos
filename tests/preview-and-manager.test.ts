import { afterEach, describe, expect, it, vi } from "vitest";
import { ADDON_ID, EVENTS, PANEL_ID, PARAM_KEY } from "../src/constants.js";
import { registerPaymosAddon } from "../src/manager.js";
import { buildPaymosStoryParameters } from "../src/mock.js";
import {
  createInitialPanelState,
  createPaymosPanelComponent,
  createPaymosPanelController,
  formatFeeRatePercent,
  parseToleranceInput,
  paymosPanelReducer,
  type ReactRuntimeLike,
} from "../src/panel.js";
import {
  attachPaymosPreviewChannel,
  cleanupPaymosPreview,
  createPaymosDecorator,
  getPaymosState,
  subscribePaymosState,
  usePaymosState,
  type StorybookChannelLike,
} from "../src/preview.js";

class MockChannel implements StorybookChannelLike {
  private readonly handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  readonly emitted: Array<{ event: string; args: unknown[] }> = [];

  on(eventName: string, listener: (...args: unknown[]) => void): void {
    let set = this.handlers.get(eventName);
    if (!set) {
      set = new Set();
      this.handlers.set(eventName, set);
    }
    set.add(listener);
  }

  off(eventName: string, listener: (...args: unknown[]) => void): void {
    this.handlers.get(eventName)?.delete(listener);
  }

  emit(eventName: string, ...args: unknown[]): void {
    this.emitted.push({ event: eventName, args });
    for (const listener of this.handlers.get(eventName) ?? []) {
      listener(...args);
    }
  }

  listenerCount(eventName: string): number {
    return this.handlers.get(eventName)?.size ?? 0;
  }
}

function makeFakeElement(): Element & { attrs: Record<string, string> } {
  const attrs: Record<string, string> = {};
  return {
    nodeType: 1,
    attrs,
    setAttribute(name: string, value: string) {
      attrs[name] = value;
    },
    removeAttribute(name: string) {
      delete attrs[name];
    },
  } as unknown as Element & { attrs: Record<string, string> };
}

function makeFixtureSecret(suffix: string): string {
  return ["whsec", "test", suffix].join("_");
}

describe("preview decorator and Storybook channel lifecycle", () => {
  afterEach(() => {
    cleanupPaymosPreview();
    delete (globalThis as { document?: unknown }).document;
    delete (globalThis as { __PAYMOS_STORYBOOK_STATE__?: unknown }).__PAYMOS_STORYBOOK_STATE__;
    delete (globalThis as { __REACT__?: unknown }).__REACT__;
    delete (globalThis as { __STORYBOOK_API__?: unknown }).__STORYBOOK_API__;
  });

  it("decorates stories framework-agnostically and sets safe data-paymos-* attributes", () => {
    const rootEl = makeFakeElement();
    const storyEl = makeFakeElement();
    (globalThis as { document?: unknown }).document = { documentElement: rootEl };

    const channel = new MockChannel();
    const decorator = createPaymosDecorator({ channel, clock: () => 1_760_000_000_000 });

    const rendered = decorator(() => storyEl, {
      id: "checkout--paid-tron",
      parameters: {
        [PARAM_KEY]: buildPaymosStoryParameters({
          status: "paid",
          token: "USDT",
          network: "TRON",
          amount: "75.00",
        }),
      },
    });

    expect(rendered).toBe(storyEl);
    expect(rootEl.attrs).toEqual({
      "data-paymos-status": "paid",
      "data-paymos-token": "USDT",
      "data-paymos-network": "TRC20",
      "data-paymos-sandbox": "true",
    });
    expect(storyEl.attrs["data-paymos-status"]).toBe("paid");
    expect(getPaymosState().storyId).toBe("checkout--paid-tron");
    expect(channel.emitted.filter((e) => e.event === "forceReRender")).toHaveLength(0);
  });

  it("emits forceReRender on STATE_UPDATED, SIMULATE_WEBHOOK, and RESET", () => {
    const channel = new MockChannel();
    const decorator = createPaymosDecorator({ channel, clock: () => 1_760_000_000_000 });
    decorator(() => "rendered", {
      id: "checkout--reactive",
      parameters: {
        [PARAM_KEY]: buildPaymosStoryParameters({
          status: "paid",
          token: "USDT",
          network: "TRC20",
        }),
      },
    });

    const updates: string[] = [];
    const unsubscribe = subscribePaymosState((s) =>
      updates.push(`${s.invoice.status}:${s.invoice.token}:${s.invoice.network}`),
    );

    channel.emit(EVENTS.STATE_UPDATED, { status: "confirming", token: "USDC", network: "BASE" });
    expect(usePaymosState().invoice.status).toBe("confirming");
    expect(channel.emitted.filter((e) => e.event === "forceReRender")).toHaveLength(1);

    channel.emit(EVENTS.SIMULATE_WEBHOOK, {
      webhookId: "evt_sbx_rerender",
      eventType: "invoice.paid",
      timestamp: 1_760_000_060,
      signatureHeader: `t=1760000060,v1=${"a".repeat(64)}`,
      rawBody: '{"event_id":"evt_sbx_rerender"}',
      event: {
        event_id: "evt_sbx_rerender",
        event_type: "invoice.paid",
        version: 1,
        occurred_at: 1_760_000_060,
        data: { status: "paid" },
      },
    });
    expect(channel.emitted.filter((e) => e.event === "forceReRender")).toHaveLength(2);

    channel.emit(EVENTS.RESET);
    expect(usePaymosState().invoice.status).toBe("paid");
    expect(usePaymosState().invoice.network).toBe("TRC20");
    expect(channel.emitted.filter((e) => e.event === "forceReRender")).toHaveLength(3);
    expect(updates).toEqual(["confirming:USDC:BASE", "paid:USDC:BASE", "paid:USDT:TRC20"]);

    unsubscribe();
  });

  it("uses React useSyncExternalStore inside usePaymosState when available and falls back safely outside render", () => {
    const syncSpy = vi.fn((subscribe, getSnapshot) => {
      expect(typeof subscribe).toBe("function");
      return getSnapshot();
    });
    (globalThis as { __REACT__?: unknown }).__REACT__ = { useSyncExternalStore: syncSpy };

    const snap = usePaymosState();
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(snap).toBe(getPaymosState());

    // Falls back gracefully when useSyncExternalStore throws (called outside React render)
    (globalThis as { __REACT__?: unknown }).__REACT__ = {
      useSyncExternalStore() {
        throw new Error("Invalid hook call");
      },
    };
    expect(usePaymosState()).toBe(getPaymosState());
  });

  it("preserves live panel overrides and webhook logs on same-story re-renders and resets on story switch", () => {
    const channel = new MockChannel();
    const decorator = createPaymosDecorator({ channel, clock: () => 1_760_000_000_000 });

    // Initial render of story A
    decorator(() => "story-a-1", {
      id: "checkout--story-a",
      parameters: {
        [PARAM_KEY]: buildPaymosStoryParameters({ status: "awaiting_payment", token: "USDT" }),
      },
    });

    // User changes status in panel and simulates a webhook
    channel.emit(EVENTS.STATE_UPDATED, { status: "confirming", token: "USDC", network: "BASE" });
    channel.emit(EVENTS.SIMULATE_WEBHOOK, {
      webhookId: "evt_sbx_keep",
      eventType: "invoice.paid",
      timestamp: 1_760_000_060,
      signatureHeader: `t=1760000060,v1=${"b".repeat(64)}`,
      rawBody: '{"event_id":"evt_sbx_keep"}',
      event: {
        event_id: "evt_sbx_keep",
        event_type: "invoice.paid",
        version: 1,
        occurred_at: 1_760_000_060,
        data: { status: "paid" },
      },
    });
    expect(getPaymosState().invoice.token).toBe("USDC");
    expect(getPaymosState().webhookEvents).toHaveLength(1);

    // Same-story re-render (e.g. Controls/args change or forceReRender) MUST preserve overrides & log
    decorator(() => "story-a-2", {
      id: "checkout--story-a",
      parameters: {
        [PARAM_KEY]: buildPaymosStoryParameters({ status: "awaiting_payment", token: "USDT" }),
      },
    });
    expect(getPaymosState().invoice.token).toBe("USDC");
    expect(getPaymosState().invoice.status).toBe("paid");
    expect(getPaymosState().webhookEvents).toHaveLength(1);

    // Switching to story B resets to story B baseline
    decorator(() => "story-b", {
      id: "checkout--story-b",
      parameters: {
        [PARAM_KEY]: buildPaymosStoryParameters({ status: "expired", token: "DAI" }),
      },
    });
    expect(getPaymosState().storyId).toBe("checkout--story-b");
    expect(getPaymosState().invoice.token).toBe("DAI");
    expect(getPaymosState().invoice.status).toBe("expired");
    expect(getPaymosState().webhookEvents).toHaveLength(0);
  });

  it("deep-freezes global state and recursively strips nested secrets and prototype keys from events and problem", () => {
    const channel = new MockChannel();
    const decorator = createPaymosDecorator({ channel });

    const maliciousProblem = Object.assign(
      {
        type: "https://paymos.io/docs/errors/codes#invalid_amount",
        title: "Bad Request",
        status: 400,
        detail: "Too small.",
        code: "invalid_amount",
        secretLeak: "super_secret_value",
      },
      JSON.parse('{"__proto__":{"polluted":true}}'),
    );

    decorator(() => null, {
      id: "checkout--hardening",
      parameters: {
        [PARAM_KEY]: {
          status: "awaiting_payment",
          problem: maliciousProblem,
        },
      },
    });

    const state = getPaymosState();
    expect(JSON.stringify(state.problem)).not.toContain("super_secret_value");
    expect(Object.prototype.hasOwnProperty.call({}, "polluted")).toBe(false);

    // Deep-freeze tampering attempt throws TypeError in strict mode
    expect(() => {
      (state.invoice.wire as { status: string }).status = "paid";
    }).toThrow(TypeError);

    const leakedSecret = makeFixtureSecret("nested_secret_999");
    const leakedAuth = `${"Bea"}rer xyz`;
    channel.emit(EVENTS.SIMULATE_WEBHOOK, {
      webhookId: "evt_sbx_nested",
      eventType: "invoice.paid_over",
      timestamp: 1_760_000_060,
      signatureHeader: `t=1760000060,v1=${"a".repeat(64)}`,
      rawBody: `{"event_id":"evt_sbx_nested","data":{"status":"paid_over","nested":{"apiSecret":"${leakedSecret}","authorization":"${leakedAuth}","accessToken":"tok_123"}}}`,
      event: {
        event_id: "evt_sbx_nested",
        event_type: "invoice.paid_over",
        version: 1,
        occurred_at: 1_760_000_060,
        data: {
          status: "paid_over",
          nested: {
            apiSecret: leakedSecret,
            authorization: leakedAuth,
            accessToken: "tok_123",
            safeField: "kept",
          },
        },
      },
      secret: leakedSecret,
    });

    const next = getPaymosState();
    const serialized = JSON.stringify(next);
    expect(serialized).not.toContain(leakedSecret);
    expect(serialized).not.toContain(leakedAuth);
    expect(serialized).not.toContain("tok_123");
    expect(serialized).toContain("kept");
    expect(() => {
      (next.webhookEvents[0]!.event.data as { status: string }).status = "hacked";
    }).toThrow(TypeError);
  });

  it("respects exposeGlobalState: false, autoMountAttribute: false, and cleans up without leaks", () => {
    const rootEl = makeFakeElement();
    (globalThis as { document?: unknown }).document = { documentElement: rootEl };
    const ch1 = new MockChannel();
    const ch2 = new MockChannel();

    const decorator = createPaymosDecorator({ channel: ch1 });
    decorator(() => "<div>ok</div>", {
      id: "checkout--private",
      parameters: {
        [PARAM_KEY]: buildPaymosStoryParameters({
          exposeGlobalState: false,
          autoMountAttribute: false,
        }),
      },
    });
    expect(
      (globalThis as { __PAYMOS_STORYBOOK_STATE__?: unknown }).__PAYMOS_STORYBOOK_STATE__,
    ).toBeUndefined();
    expect(rootEl.attrs["data-paymos-status"]).toBeUndefined();

    const dispose2 = attachPaymosPreviewChannel(ch2);
    expect(ch1.listenerCount(EVENTS.STATE_UPDATED)).toBe(0);
    expect(ch2.listenerCount(EVENTS.STATE_UPDATED)).toBe(1);

    cleanupPaymosPreview();
    expect(ch2.listenerCount(EVENTS.STATE_UPDATED)).toBe(0);
    dispose2();
  });

  it("syncs currency when STATE_UPDATED changes token without specifying currency", () => {
    const channel = new MockChannel();
    const decorator = createPaymosDecorator({ channel });
    decorator(() => null, {
      id: "checkout--currency-sync",
      parameters: {
        [PARAM_KEY]: buildPaymosStoryParameters({
          token: "USDT",
          network: "TRC20",
          amount: "50.00",
        }),
      },
    });
    expect(getPaymosState().invoice.currency).toBe("USDT");

    // Switching token alone updates currency to XAUT and network to ERC20 consistently
    channel.emit(EVENTS.STATE_UPDATED, { token: "XAUT" });
    const updated = getPaymosState();
    expect(updated.invoice.token).toBe("XAUT");
    expect(updated.invoice.currency).toBe("XAUT");
    expect(updated.invoice.network).toBe("ERC20");
    expect(updated.invoice.wire.order.currency).toBe("XAUT");
    expect(updated.invoice.wire.order.network).toBe("ERC20");
  });
});

describe("manager panel reducer, controller, formatting helpers, and Storybook __STORYBOOK_API__ registration", () => {
  afterEach(() => {
    cleanupPaymosPreview();
    delete (globalThis as { __STORYBOOK_API__?: unknown }).__STORYBOOK_API__;
    delete (globalThis as { __REACT__?: unknown }).__REACT__;
  });

  it("handles invalid tokens and prototype keys inside paymosPanelReducer without throwing", () => {
    const initial = createInitialPanelState({ token: "USDT", network: "TRC20" });
    for (const badToken of ["BTC", "__proto__", "constructor", "toString"]) {
      const next = paymosPanelReducer(initial, {
        type: "UPDATE_CONFIG",
        patch: { token: badToken as unknown as "USDT" },
      });
      expect(next.lastError).toMatch(/Unsupported Paymos token/);
      expect(next.config.token).toBe("USDT");
      expect(next.config.network).toBe("TRC20");
    }
  });

  it("auto-switches network for XAUT and clears paidLate when switching away from expired/underpaid", () => {
    let state = createInitialPanelState({
      status: "expired",
      token: "USDT",
      network: "TRC20",
      paidLate: true,
    });

    state = paymosPanelReducer(state, {
      type: "UPDATE_CONFIG",
      patch: { token: "XAUT" },
    });
    expect(state.config.token).toBe("XAUT");
    expect(state.config.network).toBe("ERC20");
    expect(state.invoice.assetCategory).toBe("gold_backed");

    state = paymosPanelReducer(state, {
      type: "UPDATE_CONFIG",
      patch: { status: "paid" },
    });
    expect(state.config.paidLate).toBe(false);
    expect(state.invoice.paidLateAt).toBeUndefined();
  });

  it("formats fee rate percentages cleanly without floating-point drift and parses empty tolerance as 300", () => {
    expect(formatFeeRatePercent("0.01")).toBe("1%");
    expect(formatFeeRatePercent("0.003")).toBe("0.3%");
    expect(formatFeeRatePercent("0.007")).toBe("0.7%");
    expect(formatFeeRatePercent("0.0075")).toBe("0.75%");
    expect(formatFeeRatePercent("0")).toBe("0%");

    expect(parseToleranceInput("")).toBe(300);
    expect(parseToleranceInput("   ")).toBe(300);
    expect(parseToleranceInput("0")).toBe(0);
    expect(parseToleranceInput("120")).toBe(120);
    expect(Number.isNaN(parseToleranceInput("-5"))).toBe(true);
    expect(Number.isNaN(parseToleranceInput("abc"))).toBe(true);
  });

  it("controller verifies ephemeral-signed webhooks via useSessionSecret without exposing the secret", async () => {
    const channel = new MockChannel();
    const controller = createPaymosPanelController({
      channel,
      clock: () => 1_760_000_100_000,
    });

    const record = await controller.simulateWebhook({ eventType: "invoice.paid" });
    expect(controller.getSecretPreviewMask()).toBe("whsec_test_••••••");

    const verdict = await controller.verifyWebhook({
      signatureHeader: record.signatureHeader,
      rawBody: record.rawBody,
      useSessionSecret: true,
      toleranceSeconds: 300,
    });
    expect(verdict.valid).toBe(true);

    // Rotating the ephemeral secret invalidates old session signature
    controller.rotateEphemeralSecret();
    const afterRotate = await controller.verifyWebhook({
      signatureHeader: record.signatureHeader,
      rawBody: record.rawBody,
      useSessionSecret: true,
      toleranceSeconds: 300,
    });
    expect(afterRotate).toMatchObject({ valid: false, reason: "signature_mismatch" });

    controller.dispose();
  });

  it("discovers real Storybook globalThis.__STORYBOOK_API__, prefers api.getChannel(), and prevents duplicate registration", () => {
    const callbackChannel = new MockChannel();
    const addonsGetChannelSpy = vi.fn(() => new MockChannel());
    const apiGetChannelSpy = vi.fn(() => callbackChannel);
    const registerCallbacks: Array<(api?: { getChannel?: () => StorybookChannelLike }) => void> = [];
    const addSpy = vi.fn();

    const fakeReact: ReactRuntimeLike = {
      createElement(type, props, ...children) {
        return { type, props, children };
      },
      useState<T>(initial: T | (() => T)) {
        const val = typeof initial === "function" ? (initial as () => T)() : initial;
        return [val, vi.fn()];
      },
      useEffect() {},
    };

    const managerAddons = {
      register: vi.fn((_id: string, cb: (api?: { getChannel?: () => StorybookChannelLike }) => void) => {
        registerCallbacks.push(cb);
      }),
      add: addSpy,
      getChannel: addonsGetChannelSpy,
    };

    (globalThis as { __STORYBOOK_API__?: unknown }).__STORYBOOK_API__ = {
      types: { PANEL: "panel" },
      addons: managerAddons,
    };
    (globalThis as { __REACT__?: unknown }).__REACT__ = fakeReact;

    // Call twice synchronously BEFORE Storybook invokes the queued register callback
    registerPaymosAddon();
    registerPaymosAddon();

    expect(managerAddons.register).toHaveBeenCalledTimes(1);
    expect(managerAddons.register).toHaveBeenCalledWith(ADDON_ID, expect.any(Function));
    // Must NEVER call addons.getChannel() early before callback execution
    expect(addonsGetChannelSpy).not.toHaveBeenCalled();

    // Now simulate Storybook running the queued register callback with `api`
    registerCallbacks[0]!({ getChannel: apiGetChannelSpy });

    expect(apiGetChannelSpy).toHaveBeenCalledTimes(1);
    expect(addonsGetChannelSpy).not.toHaveBeenCalled();
    expect(addSpy).toHaveBeenCalledTimes(1);
    expect(addSpy).toHaveBeenCalledWith(
      PANEL_ID,
      expect.objectContaining({ title: "Paymos", paramKey: PARAM_KEY }),
    );
  });

  it("clears local form inputs on Reset and obeys React Rules of Hooks across active transitions", () => {
    const controller = createPaymosPanelController();
    const setters: Array<ReturnType<typeof vi.fn>> = [];
    let hookCount = 0;

    const fakeReact: ReactRuntimeLike = {
      createElement(type, props, ...children) {
        return { type, props, children };
      },
      useState<T>(initial: T | (() => T)) {
        hookCount += 1;
        const val = typeof initial === "function" ? (initial as () => T)() : initial;
        const setter = vi.fn();
        setters.push(setter);
        return [val, setter];
      },
      useEffect() {
        hookCount += 1;
      },
    };

    const PanelComp = createPaymosPanelComponent(fakeReact, controller);

    hookCount = 0;
    expect(PanelComp({ active: false })).toBeNull();
    const inactiveHooks = hookCount;

    hookCount = 0;
    setters.length = 0;
    const tree = PanelComp({ active: true }) as {
      children: Array<{ children?: Array<{ type?: string; props?: { onClick?: () => void }; children?: string[] }> }>;
    };
    expect(hookCount).toBe(inactiveHooks);

    // Trigger Reset button onClick -> verifies all secret/form setters are cleared
    const headerBar = tree.children[0]!;
    const resetBtn = headerBar.children?.find((c) => c.type === "button");
    expect(resetBtn?.props?.onClick).toBeTypeOf("function");
    resetBtn!.props!.onClick!();
    // amountDraft, simSecret, simSecondarySecret, verifyHeader, verifyBody, verifySecret, verifyUseSessionSecret, verifyTolerance all reset
    expect(setters.slice(1).every((fn) => fn.mock.calls.length === 1)).toBe(true);

    controller.dispose();
  });

  it("allows free typing in Amount input via amountDraft and commits on valid decimal or validates on blur/Enter", () => {
    const controller = createPaymosPanelController({ initialConfig: { amount: "49.00" } });
    const stateSlots: unknown[] = [];
    let cursor = 0;

    const statefulReact: ReactRuntimeLike = {
      createElement(type, props, ...children) {
        return { type, props, children };
      },
      useState<T>(initial: T | (() => T)) {
        const idx = cursor++;
        if (!(idx in stateSlots)) {
          stateSlots[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
        }
        const setter = (next: T | ((prev: T) => T)) => {
          stateSlots[idx] =
            typeof next === "function" ? (next as (prev: T) => T)(stateSlots[idx] as T) : next;
        };
        return [stateSlots[idx] as T, setter];
      },
      useEffect() {},
    };

    const PanelComp = createPaymosPanelComponent(statefulReact, controller);
    const findAmountInput = (node: unknown): Record<string, unknown> | null => {
      if (!node || typeof node !== "object") return null;
      const el = node as { type?: unknown; props?: Record<string, unknown>; children?: unknown[] };
      if (el.type === "input" && el.props?.["aria-label"] === "Amount") {
        return el.props;
      }
      for (const child of el.children ?? []) {
        const found = findAmountInput(child);
        if (found) return found;
      }
      return null;
    };

    const renderPanel = () => {
      cursor = 0;
      return PanelComp({ active: true });
    };

    let amountProps = findAmountInput(renderPanel())!;
    expect(amountProps.value).toBe("49.00");

    // Partial/intermediate typing ("", "0.", "12.") updates draft without failing validation prematurely
    (amountProps.onChange as (e: { target: { value: string } }) => void)({ target: { value: "" } });
    amountProps = findAmountInput(renderPanel())!;
    expect(amountProps.value).toBe("");
    expect(controller.getState().lastError).toBeNull();
    expect(controller.getState().config.amount).toBe("49.00");

    (amountProps.onChange as (e: { target: { value: string } }) => void)({ target: { value: "12." } });
    amountProps = findAmountInput(renderPanel())!;
    expect(amountProps.value).toBe("12.");
    expect(controller.getState().lastError).toBeNull();

    // Blur while invalid surfaces validation error
    (amountProps.onBlur as () => void)();
    expect(controller.getState().lastError).toMatch(/positive decimal/i);

    // Valid decimal commits immediately and clears error
    (amountProps.onChange as (e: { target: { value: string } }) => void)({ target: { value: "12.50" } });
    expect(controller.getState().config.amount).toBe("12.50");
    expect(controller.getState().lastError).toBeNull();

    controller.dispose();
  });

  it("handles throwing getChannel() shims cleanly inside registerPaymosAddon without throwing", () => {
    const addSpy = vi.fn();
    const addons = {
      register(_id: string, cb: (api?: { getChannel?: () => StorybookChannelLike }) => void) {
        cb({
          getChannel() {
            throw new Error("channel not ready");
          },
        });
      },
      add: addSpy,
      getChannel() {
        throw new Error("addons channel not ready");
      },
    };

    const controller = registerPaymosAddon({
      managerApi: { types: { PANEL: "panel" }, addons },
    });
    expect(controller).not.toBeNull();
    expect(addSpy).toHaveBeenCalledTimes(1);
    controller?.dispose();
  });

  it("returns the synced story amount from controller.reset() on a synchronous channel", () => {
    const channel = new MockChannel();
    const decorator = createPaymosDecorator({ channel });
    decorator(() => null, {
      id: "checkout--custom-125",
      parameters: {
        [PARAM_KEY]: buildPaymosStoryParameters({
          status: "paid",
          token: "USDT",
          network: "TRC20",
          amount: "125.00",
        }),
      },
    });

    // Controller starts with default "49.00" baseline, then syncs with story's "125.00"
    const controller = createPaymosPanelController({ channel });
    controller.requestPreviewSync();
    expect(controller.getState().config.amount).toBe("125.00");

    // Edit amount in panel, then reset -> must return synced story amount "125.00", NOT stale "49.00"
    controller.updateConfig({ amount: "200.00" });
    expect(controller.getState().config.amount).toBe("200.00");

    const resetState = controller.reset();
    expect(resetState.config.amount).toBe("125.00");
    expect(controller.getState().config.amount).toBe("125.00");
    controller.dispose();
  });

  it("resyncs uncommitted invalid amountDraft when panelState.config changes (story switch or dropdown) while preserving draft on failed blur", () => {
    const controller = createPaymosPanelController({
      initialConfig: { amount: "49.00", status: "awaiting_payment" },
    });
    const stateSlots: unknown[] = [];
    const prevDeps: Array<readonly unknown[] | undefined> = [];
    let stateCursor = 0;
    let effectCursor = 0;

    const hookReact: ReactRuntimeLike = {
      createElement(type, props, ...children) {
        return { type, props, children };
      },
      useState<T>(initial: T | (() => T)) {
        const idx = stateCursor++;
        if (!(idx in stateSlots)) {
          stateSlots[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
        }
        const setter = (next: T | ((prev: T) => T)) => {
          stateSlots[idx] =
            typeof next === "function" ? (next as (prev: T) => T)(stateSlots[idx] as T) : next;
        };
        return [stateSlots[idx] as T, setter];
      },
      useEffect(effect, deps) {
        const idx = effectCursor++;
        const last = prevDeps[idx];
        const changed =
          !last ||
          !deps ||
          last.length !== deps.length ||
          deps.some((d, i) => !Object.is(d, last[i]));
        if (changed) {
          prevDeps[idx] = deps ? [...deps] : undefined;
          effect();
        }
      },
    };

    const PanelComp = createPaymosPanelComponent(hookReact, controller);
    const findAmountInput = (node: unknown): Record<string, unknown> | null => {
      if (!node || typeof node !== "object") return null;
      const el = node as { type?: unknown; props?: Record<string, unknown>; children?: unknown[] };
      if (el.type === "input" && el.props?.["aria-label"] === "Amount") {
        return el.props;
      }
      for (const child of el.children ?? []) {
        const found = findAmountInput(child);
        if (found) return found;
      }
      return null;
    };

    const renderPanel = () => {
      stateCursor = 0;
      effectCursor = 0;
      return PanelComp({ active: true });
    };

    // Initial render binds subscription and syncs amountDraft to "49.00"
    let amountProps = findAmountInput(renderPanel())!;
    expect(amountProps.value).toBe("49.00");

    // User types partial invalid draft "12." and blurs -> error shown, config unchanged, draft stays "12."
    (amountProps.onChange as (e: { target: { value: string } }) => void)({ target: { value: "12." } });
    amountProps = findAmountInput(renderPanel())!;
    (amountProps.onBlur as () => void)();
    amountProps = findAmountInput(renderPanel())!;
    expect(amountProps.value).toBe("12.");
    expect(controller.getState().lastError).toMatch(/positive decimal/i);

    // Changing status dropdown (same amount "49.00", new config ref) resyncs amountDraft back to "49.00"
    controller.updateConfig({ status: "paid" });
    renderPanel(); // runs useEffect with new panelState.config reference
    amountProps = findAmountInput(renderPanel())!;
    expect(amountProps.value).toBe("49.00");
    expect(controller.getState().lastError).toBeNull();

    controller.dispose();
  });

  it("disposes controller and cleans up registry when addons.register or addons.add throws, allowing retry", () => {
    const channel = new MockChannel();
    let shouldFailAdd = true;
    const addSpy = vi.fn(() => {
      if (shouldFailAdd) {
        throw new Error("boom in addons.add");
      }
    });

    const addons = {
      register(_id: string, cb: (api?: { getChannel?: () => StorybookChannelLike }) => void) {
        cb({ getChannel: () => channel });
      },
      add: addSpy,
    };

    expect(() =>
      registerPaymosAddon({
        managerApi: { types: { PANEL: "panel" }, addons },
      }),
    ).toThrow("boom in addons.add");

    // Leaked channel listener must have been disposed on failure
    expect(channel.listenerCount(EVENTS.STATE_SYNC)).toBe(0);

    // Retry after transient failure succeeds cleanly
    shouldFailAdd = false;
    const controller = registerPaymosAddon({
      managerApi: { types: { PANEL: "panel" }, addons },
    });
    expect(controller).not.toBeNull();
    expect(addSpy).toHaveBeenCalledTimes(2);
    expect(channel.listenerCount(EVENTS.STATE_SYNC)).toBe(1);
    controller?.dispose();
  });
});
