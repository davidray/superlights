# Superlights

Control WLED-based house lighting from Claude, with a self-hosted scheduler for
holidays, birthdays, and other recurring or one-off events — no cloud service,
no vendor app.

## Architecture

Two processes, one codebase (`mcp-server/`):

- **Local MCP server** (`src/index.ts`) — runs on your own machine via `claude mcp
  add`. This is what Claude talks to directly: designing scenes, previewing
  effects, calibrating devices, managing the schedule.
- **Trigger add-on** (`src/triggerServer.ts`) — a small always-on HTTP server,
  packaged as a Home Assistant add-on, that runs on whatever box is never
  asleep (a Raspberry Pi, an old Mac mini, etc.). It runs the holiday
  scheduler itself and exposes the same scene/schedule/device/calibration
  operations over HTTP, so they keep working even when your laptop is closed.

Both processes share the same source (`liveStreamController.ts`, `scenes.ts`,
`holidaySchedule.ts`, `coordinateMap.ts`, `devices.ts`, ...) — the split is
about *where* each thing runs, not different code.

Scenes render against each LED's real physical position (see **Calibration**
below) and stream over DDP, bypassing WLED's own effect engine entirely.

## Requirements

- A [WLED](https://kno.wled.ge/)-flashed LED controller on your network.
- A Home Assistant instance, for the always-on trigger add-on.
- Node.js, for the local MCP server.
- [Claude Code](https://claude.com/claude-code), to talk to it.

## Setup

Steps 1-2 below need to happen by hand (flashing hardware, installing the
add-on). After that, the MCP server ships a `setup` prompt that walks
through the rest conversationally — registering your device, calibrating
it, and configuring the schedule — checking real state instead of assuming.
Run it any time after step 3.

### 1. Flash WLED

Flash your controller with WLED and note its IP (a DHCP reservation is
recommended, since IPs get baked into config). See the
[WLED docs](https://kno.wled.ge/basics/getting-started/) if you haven't done
this before.

### 2. Install the trigger add-on

In Home Assistant: **Settings → Add-ons → Add-on Store → ⋮ → Repositories**,
add this repo's URL. Install **Superlights WLED Trigger**, set a
`trigger_token` in its Configuration tab (any long random string — e.g.
`openssl rand -hex 32`), and start it.

### 3. Set up the local MCP server

```bash
cd mcp-server
npm install
npm run build
cp .env.example .env   # fill in TRIGGER_SERVER_URL (the add-on host + port)
                        # and TRIGGER_SERVER_TOKEN (same value as step 2)
claude mcp add wled-lights -- node "$(pwd)/dist/index.js"
```

### 4. Register your device

Ask Claude to `add_device` with a name and the WLED IP from step 1 — this
writes both the local `devices.json` (used by this MCP server directly) and
the add-on's copy (used for scheduling), so control works from either side.

### 5. Calibrate

Custom scenes (as opposed to WLED's built-in effects) render against each
LED's real physical x/y position on the house, not just its index in the
strip. A device's coordinate map describes this as a list of *runs*
(physical sections, e.g. "lower-roofline") each with a few hand-placed
*waypoints* — positions are linearly interpolated between them. See
`mcp-server/calibration/eaves.json` for a real worked example (this is one
author's actual house, not a template — every layout is different).

The practical process: call `identify_leds` on the device, recording video for
its full `totalDurationSeconds` (it flashes each LED one at a time, bracketed
by solid-white sync markers). Then call `annotate_led_capture` with that
recording — it decodes the flash sequence and writes an annotated preview
image with each detected LED labeled by index, so you can visually confirm
the mapping. Pass `writeCandidateCalibration: true` to also get back a
candidate coordinate map (measured positions, not hand-traced) that you can
review and persist with `set_calibration`. `annotate_led_capture` requires
`ffmpeg` on PATH (`brew install ffmpeg` on macOS; already included in the
add-on's Docker image).

Before this automated flow existed, the process was fully manual: flash a
striped test pattern (e.g. via `set_raw_state` using the `i` per-LED field)
to physically count LEDs per run, then trace rough x/y positions from a
photo by hand — `calibration/eaves.json` is a real example of that older,
approximate approach. `get_calibration` reads back whichever process
produced it.

**A real gotcha to know about going in:** WLED itself has its own configured
total LED count and segment boundaries (visible via `get_device_state`),
*separate* from this coordinate map. If your physical LED count changes (a
recount, an added section), you need to update **both** — WLED's own LED
Preferences (Config → LED Preferences → Length, then reboot) *and* the
coordinate map via `set_calibration`. Miss the WLED side and the extra LEDs
will silently never receive any frames, live or scheduled, regardless of what
the coordinate map says.

## Scheduling model

Three priority tiers, evaluated in order — first match wins:

1. **Overrides** — one-off or recurring single-day events (birthdays,
   anniversaries, a sports schedule). Can be a fixed date, or a `rule` for
   holidays that move every year (`nthWeekday` for Thanksgiving/Memorial
   Day/Labor Day-style holidays, `easter` for the computus calculation).
2. **Holiday windows** — recurring annual date ranges (e.g. Nov 20 – Jan 5
   for Christmas).
3. **Default schedule** — the daily baseline (e.g. dusk to 10:15pm) when
   nothing else applies.

`onTime`/`offTime` accept `"HH:MM"` or the literal `"dusk"`/`"dawn"`, resolved
fresh each evaluation from the configured `latitude`/`longitude`
(`set_schedule_location`). Manage all of this with `list_schedule`,
`set_default_schedule`, `add_holiday_window`/`remove_holiday_window`, and
`add_override`/`remove_override`.

## Themes and scenes

A **scene** is one animation: `list_scenes` shows the built-in library
(spatially-aware, coded against the coordinate map). A **theme** is what a
schedule rule or `play_scene_live` actually plays: an ordered set of scenes
that the live stream rotates through, crossfading from one to the next.
`list_themes` shows the built-in ones; `christmas`, for example, moves between
candy-cane stripes, multicolor twinkle, holly bands, snowfall and a warm-white
shimmer every five minutes.

A single scene is a theme of one, so a scene `id` (or an inline scene spec,
below) works anywhere a theme is expected and plays exactly as it always has.

Which scene is showing is worked out from the clock, not from when the stream
started. A stream that restarts mid-evening (the add-on updating, a controller
rebooting) picks up at the scene it would have been on anyway.

To put together a theme without a code change, pass an inline **theme spec**
in place of an id:

```json
{
  "name": "Winter Evening",
  "scenes": ["winter-snowfall", "warm-white-shimmer", "roofline-sparkle"],
  "rotateMinutes": 10,
  "crossfadeSeconds": 5
}
```

`scenes` takes 1-12 entries, each a scene `id` or an inline scene spec.
`rotateMinutes` defaults to 5 and `crossfadeSeconds` to 3 (0 cuts hard).

### Impromptu scenes

`play_scene_live` also accepts an inline **scene spec** instead of an `id` —
a color palette plus a pattern (`solid`, `wave`, `chase`, `twinkle`, `pulse`,
`gradientDrift`, `fireworks`, `comet`, `rain`, `bounce`, `aurora`, `strobe`,
`shimmer`, `clouds`, `dancingShadows`, `fireworks1d`, `lavaLamp`)
with a few tunable knobs. That means a spontaneous, one-off request can just
be asked for in plain language and run immediately, with no code change and
no add-on release — as long as the *pattern* you want already exists; a
genuinely new pattern (new rendering math, like `fireworks` was) still needs
a code change, but from then on any color scheme for it is just a palette
swap:

> "It's date night — do something fun and romantic in aqua and mauve."

Claude composes the palette/pattern spec and streams it live, interpreted
against the same rendering pipeline as the built-in scenes. Ask for it to
keep running ("...for the rest of the night") or for a fixed duration; either
way, `stop_live` cancels it.

This is also the right home for a one-off personal/team-color variant —
e.g. a "game day" chase in one household's team colors — rather than adding
it as a permanent `scenes.ts` entry that ships to every installer. It's a
two-color version of the same wrapped-band-chase math as the built-in
`patriotic-wave` scene, expressed as a `SceneSpec` (see `sceneSpec.ts`):

```json
{
  "name": "Game Day",
  "palette": [[0, 46, 93], [255, 255, 255]],
  "pattern": "chase",
  "bandWidth": 0.125,
  "speed": 0.17
}
```

Swap in your own team's/school's colors and tune `bandWidth` (band count)
and `speed` (chase rate) to taste, then pass this as `scene` to
`play_scene_live` in place of a scene `id`.

The same spec works as the `theme` of a schedule rule (`set_default_schedule`,
`add_holiday_window`, `add_override`), so a recurring or scheduled one-off —
say, every game day — can use it without a `scenes.ts` entry either.

## Security note

The add-on runs with `host_network: true`, binding its HTTP server directly
to the host's network rather than through Docker's usual isolation. Keep it
on your LAN; don't port-forward it to the internet without adding your own
layer in front (a reverse proxy, VPN, etc.) — the bearer-token auth alone
isn't hardened for public exposure.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for architecture conventions, the
deploy loop, and notes on using Claude Code to work on this repo.

## License

MIT — see [LICENSE](LICENSE).

## A note on how this was built

Most of this codebase — the MCP tools, the trigger add-on, the scheduler, the
scene rendering — was written by Claude (Anthropic), working directly with
the repo owner through Claude Code. See [CONTRIBUTING.md](CONTRIBUTING.md)
for how that's worked in practice.
