import { DdpSender } from "./ddp.js";
import { toLedColor } from "./colorCorrection.js";
import { resolveDevice } from "./devices.js";
import { loadCoordinateMap, allLedPositions } from "./coordinateMap.js";
import type { Scene } from "./scenes.js";
import { resolveTheme, themeScene, type ThemeRef } from "./themes.js";

interface LiveStream {
  /** Unique per registration, so a deferred/stale stop (keyed only by device name) can
   *  tell whether the stream it was scheduled against is still the current one before
   *  tearing anything down. */
  id: number;
  timer: ReturnType<typeof setInterval>;
  sender: DdpSender;
  stopTimeout?: ReturnType<typeof setTimeout>;
  /** Set only for a caller-supplied durationSeconds > 20 (the deferred-stop case).
   *  Watchdog-only bookkeeping: normal stops always happen via stopTimeout first --
   *  this is purely a backstop for if that somehow never fires (a process/container
   *  hiccup, an unhandled exception, etc.). Left unset for open-ended streams (no
   *  duration given), which are meant to run until explicitly stopped. */
  expectedStopAt?: number;
}

const liveStreams = new Map<string, LiveStream>();
let nextStreamId = 1;

const WATCHDOG_INTERVAL_MS = 30_000;
// Tolerance for the primary stopTimeout's own scheduling jitter before the watchdog
// treats a still-running stream as stuck rather than just running a little behind.
const WATCHDOG_GRACE_MS = 30_000;

/** True if a duration-bound stream is overdue to have stopped on its own, given the
 *  current time and grace period. Pure and separately testable from the setInterval
 *  loop that calls it against real wall-clock time. */
export function isStreamOverdue(expectedStopAt: number | undefined, now: number, grace = WATCHDOG_GRACE_MS): boolean {
  return expectedStopAt !== undefined && now > expectedStopAt + grace;
}

// unref'd so this alone never keeps a short-lived process (e.g. the test runner)
// alive -- in the real server processes, the HTTP listener / stdio transport already
// does that, and this still fires normally on schedule either way.
setInterval(() => {
  const now = Date.now();
  for (const [device, stream] of liveStreams) {
    if (isStreamOverdue(stream.expectedStopAt, now)) {
      const overdueBy = ((now - stream.expectedStopAt!) / 1000).toFixed(0);
      console.error(
        `[liveStreamController] watchdog: stream for "${device}" is ${overdueBy}s past its expected stop time -- ` +
          `force-stopping (the primary stopTimeout should have fired by now and didn't)`
      );
      stopStream(device);
    }
  }
}, WATCHDOG_INTERVAL_MS).unref();

/**
 * Whether THIS process currently has an active stream for `device`. Note that the
 * local MCP server and the trigger add-on are separate OS processes that each get
 * their own private `liveStreams` map (see README/CONTRIBUTING) -- this only reflects
 * this process's own state, not the other one's. Callers that need the full picture
 * (e.g. before starting a new stream) should also check the other process via
 * triggerServerClient.ts's streamActive, where configured.
 */
export function isStreaming(device: string): boolean {
  return liveStreams.has(device);
}

/** Stops whatever stream currently owns `device`, regardless of id. Only call this
 *  when the caller genuinely wants to preempt the current stream (e.g. a fresh
 *  playSceneLive call, or an explicit stop_live request) -- not from a deferred
 *  callback that only owns one specific stream generation. */
export function stopStream(device: string): boolean {
  const stream = liveStreams.get(device);
  if (!stream) return false;
  clearInterval(stream.timer);
  if (stream.stopTimeout) clearTimeout(stream.stopTimeout);
  stream.sender.close();
  liveStreams.delete(device);
  return true;
}

/** Stops the stream for `device` only if it's still the same registration as `id` --
 *  i.e. no newer stream has replaced it since. Used by deferred/timed stops so they
 *  never kill a stream they don't own. */
function stopStreamIfCurrent(device: string, id: number): void {
  const stream = liveStreams.get(device);
  if (!stream || stream.id !== id) return;
  stopStream(device);
}

export interface PlaySceneOptions {
  durationSeconds?: number;
  fps?: number;
}

export interface PlaySceneResult {
  /** What is playing. For a multi-scene theme this is the composite that rotates
   *  through its scenes, named after the theme. */
  scene: Scene;
  /** Names of the scenes being rotated through, in order (one entry for a plain scene). */
  sceneNames: string[];
  /** true if streaming continues after this call returns (long/open-ended run) */
  backgrounded: boolean;
}

/**
 * Stream a theme (or a single scene, which is a theme of one) to a WLED device over
 * DDP, bypassing its effect engine. A multi-scene theme rotates on the wall clock.
 * Runs of 20s or less resolve only once playback finishes; longer or open-ended
 * runs start immediately and keep streaming in the background — call stopStream
 * to cancel those.
 */
export async function playSceneLive(device: string, themeRef: ThemeRef, opts: PlaySceneOptions = {}): Promise<PlaySceneResult> {
  const theme = resolveTheme(themeRef);
  const sceneNames = theme.scenes.map((s) => s.name);

  const host = resolveDevice(device);
  const map = loadCoordinateMap(device);
  const positions = allLedPositions(map);
  const fps = opts.fps ?? 30;

  stopStream(device);
  const sender = new DdpSender(host);
  const start = Date.now();
  const scene = themeScene(theme, start / 1000);

  const tick = async () => {
    const t = (Date.now() - start) / 1000;
    try {
      await sender.sendFrame(positions.map((p) => toLedColor(scene.render(p, t))));
    } catch (err) {
      console.error(`[playSceneLive] send failed for ${device}: ${(err as Error).message}`);
    }
  };

  const id = nextStreamId++;
  const timer = setInterval(tick, 1000 / fps);
  const stream: LiveStream = { id, timer, sender };
  liveStreams.set(device, stream);
  await tick();

  const durationSeconds = opts.durationSeconds;
  if (durationSeconds !== undefined && durationSeconds <= 20) {
    await new Promise((resolve) => setTimeout(resolve, durationSeconds * 1000));
    // Only stop the stream we started -- a newer playSceneLive call (or an explicit
    // stop_live) may have already replaced it on this device while we were asleep.
    stopStreamIfCurrent(device, id);
    return { scene, sceneNames, backgrounded: false };
  }

  if (durationSeconds !== undefined) {
    stream.stopTimeout = setTimeout(() => stopStreamIfCurrent(device, id), durationSeconds * 1000);
    stream.expectedStopAt = Date.now() + durationSeconds * 1000;
  }
  return { scene, sceneNames, backgrounded: true };
}
