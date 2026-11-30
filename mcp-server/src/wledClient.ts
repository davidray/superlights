import { httpFetch } from "./httpFetch.js";

export interface WledSegment {
  id?: number;
  start?: number;
  stop?: number;
  len?: number;
  n?: string;
  grp?: number;
  spc?: number;
  of?: number;
  on?: boolean;
  bri?: number;
  sel?: boolean;
  col?: (number[] | string)[];
  fx?: number | string;
  sx?: number | string;
  ix?: number | string;
  pal?: number | string;
  rev?: boolean;
  mi?: boolean;
  c1?: number;
  c2?: number;
  c3?: number;
  [key: string]: unknown;
}

export interface WledState {
  on?: boolean | "t";
  bri?: number;
  transition?: number;
  ps?: number | string;
  psave?: number;
  sb?: boolean;
  ib?: boolean;
  sc?: boolean;
  pdel?: number;
  mainseg?: number;
  v?: boolean;
  seg?: WledSegment[] | WledSegment;
  playlist?: {
    ps: number[];
    dur?: number | number[];
    transition?: number | number[];
    repeat?: number;
    end?: number;
  };
  nl?: {
    on?: boolean;
    dur?: number;
    mode?: number;
    tbri?: number;
  };
  [key: string]: unknown;
}

export interface WledInfo {
  ver: string;
  name: string;
  fxcount: number;
  palcount: number;
  leds: { count: number; maxseg: number; maxpwr: number; pwr: number };
  /** True while WLED is displaying realtime data (DDP, E1.31, ...) instead of its own state. */
  live?: boolean;
  /** Realtime protocol in use, e.g. "DDP". Empty when not live. */
  lm?: string;
  /** IP of the realtime sender. Empty when not live. */
  lip?: string;
  [key: string]: unknown;
}

export interface LiveStreamStatus {
  active: boolean;
  protocol?: string;
  source?: string;
}

/**
 * Whether the device is showing a realtime stream rather than its own state. While
 * one is active, /json/state still reports the effect and colors WLED would fall
 * back to, not what the LEDs are showing.
 */
export function liveStreamStatus(info: Pick<WledInfo, "live" | "lm" | "lip">): LiveStreamStatus {
  if (!info.live) return { active: false };
  return {
    active: true,
    ...(info.lm ? { protocol: info.lm } : {}),
    ...(info.lip ? { source: info.lip } : {}),
  };
}

async function req(baseUrl: string, path: string, init?: RequestInit): Promise<unknown> {
  return httpFetch({
    url: `http://${baseUrl}${path}`,
    init,
    onNetworkError: (err) =>
      new Error(`Could not reach WLED device at ${baseUrl} (${(err as Error).message}). Is it powered on and on the network?`),
    onHttpError: async (res) => {
      const body = await res.text().catch(() => "");
      return new Error(`WLED at ${baseUrl} returned HTTP ${res.status} for ${path}: ${body}`);
    },
    parseBody: (res) => res.json(),
  });
}

export class WledClient {
  constructor(private baseUrl: string) {}

  async getState(): Promise<WledState> {
    return (await req(this.baseUrl, "/json/state")) as WledState;
  }

  async getInfo(): Promise<WledInfo> {
    return (await req(this.baseUrl, "/json/info")) as WledInfo;
  }

  async postState(state: WledState): Promise<unknown> {
    return req(this.baseUrl, "/json/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state),
    });
  }

  async getEffects(): Promise<string[]> {
    return (await req(this.baseUrl, "/json/eff")) as string[];
  }

  async getPalettes(): Promise<string[]> {
    return (await req(this.baseUrl, "/json/pal")) as string[];
  }

  async getFxData(): Promise<string[]> {
    return (await req(this.baseUrl, "/json/fxdata")) as string[];
  }

  async getPresets(): Promise<Record<string, unknown>> {
    return (await req(this.baseUrl, "/presets.json")) as Record<string, unknown>;
  }
}

export function findByName(names: string[], query: string): number | undefined {
  const lower = query.trim().toLowerCase();
  const exact = names.findIndex((n) => n.toLowerCase() === lower);
  if (exact >= 0) return exact;
  const partial = names.findIndex((n) => n.toLowerCase().includes(lower));
  return partial >= 0 ? partial : undefined;
}
