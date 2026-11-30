import { findScene, type LedContext, type RGB, type Scene } from "./scenes.js";
import { assertSceneRef, buildSceneFromSpec, sceneLabel, type SceneRef, type SceneSpec } from "./sceneSpec.js";

// A theme is what a schedule rule (or play_scene_live) actually plays: an ordered list
// of scenes that the live stream rotates through, crossfading from one to the next.
// A single scene is just a theme of one, so every scene id and inline scene spec is
// also a valid theme reference and plays exactly as it did before themes existed.

export const DEFAULT_ROTATE_MINUTES = 5;
export const DEFAULT_CROSSFADE_SECONDS = 3;
const MAX_THEME_SCENES = 12;
const MAX_CROSSFADE_SECONDS = 30;

/** A built-in, named theme (see `themes` below). */
export interface Theme {
  id: string;
  name: string;
  description: string;
  scenes: SceneRef[];
  rotateMinutes: number;
}

/** An ad-hoc theme described as data, the theme-level counterpart of a SceneSpec. */
export interface ThemeSpec {
  /** Human-readable label used in status messages. */
  name?: string;
  /** 1-12 scenes, each a registered scene id or an inline scene spec, played in order. */
  scenes: SceneRef[];
  /** Minutes each scene plays before rotating to the next. Default 5. */
  rotateMinutes?: number;
  /** Seconds of crossfade between scenes; 0 cuts hard. Default 3. */
  crossfadeSeconds?: number;
}

/** A theme id, a scene id, an inline scene spec (a theme of one), or an inline theme spec. */
export type ThemeRef = string | SceneSpec | ThemeSpec;

export const themes: Theme[] = [
  {
    id: "christmas",
    name: "Christmas",
    description: "Rotates through candy-cane stripes, multicolor twinkle, holly bands, falling snow, and a warm-white shimmer.",
    scenes: ["candy-cane-chase", "christmas-twinkle", "holly-bands", "winter-snowfall", "warm-white-shimmer"],
    rotateMinutes: DEFAULT_ROTATE_MINUTES,
  },
];

export function findTheme(id: string): Theme | undefined {
  return themes.find((t) => t.id === id);
}

export function isThemeSpec(ref: unknown): ref is ThemeSpec {
  return typeof ref === "object" && ref !== null && Array.isArray((ref as { scenes?: unknown }).scenes);
}

/**
 * Validates a theme reference arriving as raw JSON (the trigger server's HTTP routes, a
 * hand-edited holidaySchedule.json). Mirrors the zod themeRef in index.ts. Like
 * assertSceneRef, a string id is only checked for being non-empty: whether it names a
 * real theme or scene is decided when it is played.
 */
export function assertThemeRef(ref: unknown, field = "theme"): asserts ref is ThemeRef {
  if (!isThemeSpec(ref)) return assertSceneRef(ref, field);
  if (ref.scenes.length < 1 || ref.scenes.length > MAX_THEME_SCENES) {
    throw new Error(`Invalid ${field}.scenes: expected 1-${MAX_THEME_SCENES} scenes.`);
  }
  ref.scenes.forEach((scene, i) => assertSceneRef(scene, `${field}.scenes[${i}]`));
  if (ref.name !== undefined && typeof ref.name !== "string") throw new Error(`Invalid ${field}.name: must be a string.`);
  const rotate = ref.rotateMinutes;
  if (rotate !== undefined && (typeof rotate !== "number" || !Number.isFinite(rotate) || rotate <= 0)) {
    throw new Error(`Invalid ${field}.rotateMinutes ${JSON.stringify(rotate)}: must be a positive number.`);
  }
  const fade = ref.crossfadeSeconds;
  if (fade !== undefined && (typeof fade !== "number" || !Number.isFinite(fade) || fade < 0 || fade > MAX_CROSSFADE_SECONDS)) {
    throw new Error(`Invalid ${field}.crossfadeSeconds ${JSON.stringify(fade)}: must be 0-${MAX_CROSSFADE_SECONDS}.`);
  }
}

/** Short label for logs and status messages. */
export function themeLabel(ref: ThemeRef): string {
  if (isThemeSpec(ref)) return ref.name ?? `inline theme (${ref.scenes.length} scenes)`;
  return sceneLabel(ref);
}

/** A theme with its scenes looked up and its timing filled in, ready to render. */
export interface ResolvedTheme {
  name: string;
  scenes: Scene[];
  rotateSeconds: number;
  crossfadeSeconds: number;
}

function resolveScene(ref: SceneRef): Scene {
  if (typeof ref !== "string") return buildSceneFromSpec(ref);
  const scene = findScene(ref);
  if (!scene) throw new Error(`Unknown scene "${ref}".`);
  return scene;
}

/** Look up a theme reference. A string is tried as a theme id first, then as a scene id. */
export function resolveTheme(ref: ThemeRef): ResolvedTheme {
  let name: string;
  let sceneRefs: SceneRef[];
  let rotateMinutes = DEFAULT_ROTATE_MINUTES;
  let crossfadeSeconds = DEFAULT_CROSSFADE_SECONDS;

  if (typeof ref === "string") {
    const theme = findTheme(ref);
    if (theme) {
      name = theme.name;
      sceneRefs = theme.scenes;
      rotateMinutes = theme.rotateMinutes;
    } else {
      const scene = findScene(ref);
      if (!scene) throw new Error(`Unknown theme or scene "${ref}".`);
      return { name: scene.name, scenes: [scene], rotateSeconds: rotateMinutes * 60, crossfadeSeconds };
    }
  } else if (isThemeSpec(ref)) {
    if (!ref.scenes.length) throw new Error("A theme needs at least one scene.");
    name = ref.name ?? "Custom Theme";
    sceneRefs = ref.scenes;
    rotateMinutes = ref.rotateMinutes ?? rotateMinutes;
    crossfadeSeconds = ref.crossfadeSeconds ?? crossfadeSeconds;
  } else {
    const scene = buildSceneFromSpec(ref);
    return { name: scene.name, scenes: [scene], rotateSeconds: rotateMinutes * 60, crossfadeSeconds };
  }

  const rotateSeconds = rotateMinutes * 60;
  return {
    name,
    scenes: sceneRefs.map(resolveScene),
    rotateSeconds,
    // A fade can never outlast the slot it leads into.
    crossfadeSeconds: Math.min(crossfadeSeconds, rotateSeconds),
  };
}

export interface ThemeBlend {
  /** Index of the scene being faded out; equals `to` outside a crossfade. */
  from: number;
  /** Index of the scene whose slot this is. */
  to: number;
  /** 0-1 share of `to` in the output. 1 outside a crossfade. */
  mix: number;
}

/**
 * Which scene(s) a theme shows at a wall-clock time. The slot is derived from the clock
 * alone (seconds since the epoch), not from when the stream started, so a restarted
 * stream lands on the same scene it would have been showing anyway, and the first few
 * seconds of each slot crossfade in from the previous scene.
 */
export function themeBlendAt(sceneCount: number, rotateSeconds: number, crossfadeSeconds: number, wallSeconds: number): ThemeBlend {
  if (sceneCount <= 1) return { from: 0, to: 0, mix: 1 };
  const slot = Math.floor(wallSeconds / rotateSeconds);
  const to = ((slot % sceneCount) + sceneCount) % sceneCount;
  const within = wallSeconds - slot * rotateSeconds;
  if (crossfadeSeconds <= 0 || within >= crossfadeSeconds) return { from: to, to, mix: 1 };
  const linear = within / crossfadeSeconds;
  return { from: (to - 1 + sceneCount) % sceneCount, to, mix: linear * linear * (3 - 2 * linear) };
}

/**
 * One Scene that plays a whole theme: render() shows the scene whose slot the wall clock
 * is in, blended with the previous one during a crossfade. `startWallSeconds` is the
 * wall-clock time corresponding to render's t=0. A theme of one returns that scene as is.
 */
export function themeScene(theme: ResolvedTheme, startWallSeconds: number): Scene {
  if (theme.scenes.length === 1) return theme.scenes[0];
  // render() is called once per LED with the same t, so work out the blend once per frame.
  let memo: { t: number; blend: ThemeBlend } | undefined;
  const render = (ctx: LedContext, t: number): RGB => {
    if (!memo || memo.t !== t) {
      memo = { t, blend: themeBlendAt(theme.scenes.length, theme.rotateSeconds, theme.crossfadeSeconds, startWallSeconds + t) };
    }
    const { from, to, mix } = memo.blend;
    const next = theme.scenes[to].render(ctx, t);
    if (mix >= 1) return next;
    const prev = theme.scenes[from].render(ctx, t);
    return [
      Math.round(prev[0] + (next[0] - prev[0]) * mix),
      Math.round(prev[1] + (next[1] - prev[1]) * mix),
      Math.round(prev[2] + (next[2] - prev[2]) * mix),
    ];
  };
  return { id: "theme", name: theme.name, description: `Theme rotating through ${theme.scenes.length} scenes.`, render };
}
