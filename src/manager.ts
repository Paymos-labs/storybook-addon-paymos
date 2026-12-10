import { ADDON_ID, PANEL_ID, PARAM_KEY } from "./constants.js";
import {
  createPaymosPanelComponent,
  createPaymosPanelController,
  type PaymosPanelController,
  type ReactRuntimeLike,
} from "./panel.js";
import type { StorybookChannelLike } from "./preview.js";

const MANAGER_REGISTERED_SYMBOL = Symbol.for("paymos.storybook.manager.registered");

export interface StorybookManagerCallbackApiLike {
  getChannel?: () => StorybookChannelLike | undefined;
}

export interface StorybookManagerAddonsLike {
  register(addonId: string, callback: (api?: StorybookManagerCallbackApiLike) => void): void;
  add(
    panelId: string,
    config: {
      type: string;
      title: string;
      paramKey?: string;
      match?: (context: { viewMode?: string }) => boolean;
      render: (props: { active?: boolean }) => unknown;
    },
  ): void;
  getChannel?: () => StorybookChannelLike | undefined;
}

export interface StorybookManagerApiLike {
  addons: StorybookManagerAddonsLike;
  types?: {
    PANEL?: string;
  };
}

export interface RegisterPaymosAddonOptions {
  managerApi?: StorybookManagerApiLike | null;
  react?: ReactRuntimeLike | null;
  channel?: StorybookChannelLike | null;
}

interface ManagerRegistryState {
  readonly registered: WeakSet<object>;
  readonly controllers: WeakMap<object, PaymosPanelController>;
}

interface GlobalStorybookManagerHost {
  /** Primary Storybook 8/9/10/11 Manager API global (`storybook/manager-api` / `@storybook/manager-api`). */
  __STORYBOOK_API__?: StorybookManagerApiLike;
  /** Compatibility fallback for custom or legacy manager shims. */
  __STORYBOOK_MODULE_MANAGER_API__?: StorybookManagerApiLike;
  __REACT__?: ReactRuntimeLike;
  React?: ReactRuntimeLike;
  [MANAGER_REGISTERED_SYMBOL]?: ManagerRegistryState;
}

function getManagerHost(): GlobalStorybookManagerHost {
  return globalThis as unknown as GlobalStorybookManagerHost;
}

function getRegisteredRegistry(): ManagerRegistryState {
  const host = getManagerHost();
  let registry = host[MANAGER_REGISTERED_SYMBOL];
  if (!registry) {
    registry = {
      registered: new WeakSet<object>(),
      controllers: new WeakMap<object, PaymosPanelController>(),
    };
    host[MANAGER_REGISTERED_SYMBOL] = registry;
  }
  return registry;
}

function isManagerApiLike(candidate: unknown): candidate is StorybookManagerApiLike {
  return (
    candidate !== null &&
    typeof candidate === "object" &&
    typeof (candidate as { addons?: { register?: unknown } }).addons?.register === "function" &&
    typeof (candidate as { addons?: { add?: unknown } }).addons?.add === "function"
  );
}

function resolveManagerApi(explicit?: StorybookManagerApiLike | null): StorybookManagerApiLike | null {
  if (explicit === null) return null;
  if (isManagerApiLike(explicit)) return explicit;
  const host = getManagerHost();
  if (isManagerApiLike(host.__STORYBOOK_API__)) {
    return host.__STORYBOOK_API__;
  }
  if (isManagerApiLike(host.__STORYBOOK_MODULE_MANAGER_API__)) {
    return host.__STORYBOOK_MODULE_MANAGER_API__;
  }
  return null;
}

function resolveReactRuntime(explicit?: ReactRuntimeLike | null): ReactRuntimeLike | null {
  if (explicit) return explicit;
  const host = getManagerHost();
  const candidate = host.__REACT__ ?? host.React;
  if (
    candidate &&
    typeof candidate.createElement === "function" &&
    typeof candidate.useState === "function" &&
    typeof candidate.useEffect === "function"
  ) {
    return candidate;
  }
  return null;
}

function safeResolveChannel(
  explicit: StorybookChannelLike | null | undefined,
  api: StorybookManagerCallbackApiLike | undefined,
  addons: StorybookManagerAddonsLike,
): StorybookChannelLike | null {
  if (explicit) {
    return explicit;
  }
  if (typeof api?.getChannel === "function") {
    try {
      const fromApi = api.getChannel();
      if (fromApi) {
        return fromApi;
      }
    } catch {
      // Fall through to addons.getChannel() when api shim throws before channel init.
    }
  }
  if (typeof addons.getChannel === "function") {
    try {
      const fromAddons = addons.getChannel();
      if (fromAddons) {
        return fromAddons;
      }
    } catch {
      // Channel unavailable in headless/uninitialized manager shim.
    }
  }
  return null;
}

/**
 * Registers the Paymos Storybook addon panel with Storybook's Manager API (Storybook 8, 9, 10, and 11).
 * Idempotent per manager `addons` instance so loading via both `preset.js` and package `exports`
 * never registers duplicate panels.
 */
export function registerPaymosAddon(
  options: RegisterPaymosAddonOptions = {},
): PaymosPanelController | null {
  const managerApi = resolveManagerApi(options.managerApi);
  if (!managerApi) {
    return null;
  }

  const registry = getRegisteredRegistry();
  if (registry.registered.has(managerApi.addons)) {
    return registry.controllers.get(managerApi.addons) ?? null;
  }
  registry.registered.add(managerApi.addons);

  let controller: PaymosPanelController | null = null;
  const cleanupFailedRegistration = () => {
    if (controller) {
      controller.dispose();
      controller = null;
    }
    registry.controllers.delete(managerApi.addons);
    registry.registered.delete(managerApi.addons);
  };

  try {
    managerApi.addons.register(ADDON_ID, (api) => {
      try {
        const channel = safeResolveChannel(options.channel, api, managerApi.addons);
        controller = createPaymosPanelController({ channel });
        registry.controllers.set(managerApi.addons, controller);

        const panelType = managerApi.types?.PANEL ?? "panel";
        let cachedReact: ReactRuntimeLike | null = null;
        let cachedComponent: ((props: { active?: boolean }) => unknown) | null = null;

        managerApi.addons.add(PANEL_ID, {
          type: panelType,
          title: "Paymos",
          paramKey: PARAM_KEY,
          match: ({ viewMode }) => viewMode === "story",
          render: ({ active }) => {
            const reactRuntime = resolveReactRuntime(options.react);
            if (!reactRuntime || !controller) {
              return null;
            }
            if (cachedReact !== reactRuntime || cachedComponent === null) {
              cachedReact = reactRuntime;
              cachedComponent = createPaymosPanelComponent(reactRuntime, controller);
            }
            return reactRuntime.createElement(cachedComponent, { active: Boolean(active) });
          },
        });
      } catch (error) {
        cleanupFailedRegistration();
        throw error;
      }
    });
  } catch (error) {
    cleanupFailedRegistration();
    throw error;
  }

  return controller;
}

// Automatically register when loaded by Storybook as a `managerEntries` module.
if (resolveManagerApi() !== null) {
  registerPaymosAddon();
}
