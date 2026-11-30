# Changelog

Versions here match `config.yaml`'s `version` — every bump is server-side code
(`triggerServer.ts` or something it imports) that only takes effect once the
add-on rebuilds. Local-only changes (`index.ts`, `triggerServerClient.ts`)
don't need a bump and aren't listed here.

## 0.15.0

- Themes. A schedule rule now plays a **theme**: an ordered set of scenes
  that the live stream rotates through every few minutes, crossfading from
  one to the next. A single scene is a theme of one, so every existing scene
  id and inline scene spec is still valid and plays as before.
- New built-in `christmas` theme, rotating every 5 minutes through
  `candy-cane-chase` and four new scenes: `christmas-twinkle`, `holly-bands`,
  `winter-snowfall` and `warm-white-shimmer`. An existing Christmas window
  keeps playing `candy-cane-chase` on its own until it is pointed at the
  theme (`add_holiday_window` with `theme: "christmas"`).
- Inline theme specs (`{ scenes, rotateMinutes?, crossfadeSeconds? }`) work
  anywhere a theme is expected, for a custom rotation with no release.
- The scene a theme shows is derived from the clock rather than from when the
  stream started, so a stream that restarts mid-evening resumes on the scene
  it would have been showing.
- Schedule rules name what they play in a `theme` field, replacing `scene`.
  A stored schedule is migrated when it is read, and a rule sent with the old
  `scene` field is still accepted, so nothing needs re-entering.
- Changing what a rule plays while it is already playing now takes effect on
  the scheduler's next tick. Previously the change waited for the rule's next
  on/off transition.
- `POST /trigger` with `action: "scene"` accepts a theme id or theme spec in
  `scene` (or `theme`), and its response lists the scenes being rotated
  through as `scenes`.

## 0.14.0

- Scene colors are now gamma-corrected before they're streamed to the LEDs.
  Palettes are written as screen (sRGB) colors, but WLED drives realtime DDP
  data straight to the LEDs without its own gamma correction, so mixed colors
  came out washed out: Halloween's orange read as yellow, BYU's blue looked
  pale. Each channel is now corrected relative to the color's brightest
  channel, so every scene gets stronger, truer colors while keeping the
  brightness levels it was tuned for. Pure red, green, blue, white, and black
  are unchanged. Applies to every built-in scene and inline scene spec.

## 0.13.0

- Five new scene-spec patterns modeled on effects that arrived in WLED 16:
  `shimmer` (Shimmer), `clouds` (Color Clouds), `dancingShadows` (PS Dancing
  Shadows), `fireworks1d` (PS Fireworks 1D / Starburst) and `lavaLamp` (Lava
  Lamp / Magma). They're reimplemented here against each LED's physical
  position and streamed over DDP like every other scene, so they don't depend
  on the controller's firmware.
- Six built-in scenes now use them (scene ids are unchanged, so existing
  schedules pick up the new looks automatically):
  - `st-patricks-shimmer`: green shimmer with gliding highlights.
  - `new-years-sparkle`: gold and white fireworks bursting along the roofline.
  - `valentines-glow`: red and pink lava-lamp blobs.
  - `halloween-flicker`: orange and purple dancing shadows, still flickering.
  - `autumn-harvest` and `easter-pastels`: drifting color clouds.

## 0.12.0

- The scheduler now re-asserts the state it last applied instead of only firing
  on transitions. It used to power a device off at its offTime and then never
  look at it again until the next rule change, so a WLED controller that
  rebooted overnight (and came up lit by its own power-on default) or was
  switched on from the WLED app stayed on until dusk. Each tick it reads the
  device's power state and, only if it disagrees with the rule -- or the live
  stream has gone away during the on period -- re-sends the transition. An
  unreachable device is skipped and retried next tick.

## 0.11.0

- Let schedule rules (default schedule, holiday windows, overrides) take an
  inline scene spec (palette + pattern) as their `scene`, not just a scene id.
  Removing the `byu-game-day` built-in in 0.6.0 left every game-day override
  pointing at a scene that no longer existed, so those days never turned the
  lights on. Existing string scene ids keep working unchanged; raw JSON sent to
  the `/schedule/*` routes is now validated against the scene-spec shape too.

## 0.10.1

- Version-only bump, no functional change — HA's Supervisor wasn't picking up
  the 0.10.0 update, so this nudges it to notice.

## 0.10.0

- Schedule multiple devices independently. Rules were previously evaluated to a
  single global winner, so at most one device could ever be on: a rule for one
  device (e.g. a new lamp) would preempt another's schedule (e.g. the house)
  and turn it off. Rules are now evaluated per device — each device gets its
  own winner through the same three priority tiers, and the scheduler
  reconciles every device each tick. `defaultSchedule` (one global) becomes
  `defaultSchedules` (one per device, upserted by device); an existing config
  file in the old shape is migrated automatically on first read. Adds
  `remove_default_schedule` and `DELETE /schedule/default/<device>`. One
  device failing to transition (unplugged, mid-reboot) no longer blocks the
  others.

## 0.9.0

- Fix `roofline-sparkle` rendering as a solid blue house: the blue-white tint
  was applied to every LED (off pixels included), leaving a constant blue
  floor. Off pixels are now true black, sparkles are about half as bright,
  denser (with a base density so ground-level runs participate too), and fade
  in/out on per-LED clocks instead of snapping at 8 fps.

## 0.8.0

- Add a watchdog that force-stops any duration-bound live scene if it outlives
  its own stop timer by more than 30s — a backstop against whatever caused a
  scene to keep streaming for hours past its configured duration.

## 0.7.0

- Add six new `play_scene_live` scene-spec patterns: `fireworks`, `comet`,
  `rain`, `bounce`, `aurora`, `strobe`.

## 0.6.0

- **Security:** reject calibration paths that escape the calibration directory
  (path traversal), reject device hosts that aren't a bare hostname/IP (SSRF),
  compare the bearer token in constant time, and enforce on the HTTP trigger
  API the same input validation the MCP tools already enforce (brightness/
  preset/effect bounds, schedule window/override formats).
- Fix the scheduler leaving a device's stream/power on indefinitely when the
  active rule hands off to a different device.
- Fix a race where a short scene's deferred stop could kill a longer scene
  that had since replaced it on the same device.
- Add a best-effort check/stop so a live scene started from one process (the
  local MCP server or this add-on) can be noticed and stopped from the other.
- Remove the `byu-game-day` built-in scene in favor of a documented inline
  scene-spec example (see the main README's "Impromptu scenes" section).
- Reuse DDP frame buffers instead of allocating fresh ones every frame;
  parallelize independent WLED HTTP calls.
- Dedupe HTTP-client and JSON-config-store boilerplate; centralize MCP tool
  error handling; remove dead code.

## 0.5.0

- Add device and calibration management tools (`add_device`, `remove_device`,
  `get_calibration`, `set_calibration`), writing to both the local config and
  this add-on.

## 0.4.0

- `play_scene_live` accepts an inline palette+pattern spec (`solid`, `wave`,
  `chase`, `twinkle`, `pulse`, `gradientDrift`) instead of only a registered
  scene id, so a one-off scene request needs no code change.

## 0.3.1

- Add the `byu-game-day` scene. (Removed in 0.6.0.)

## 0.3.0

- Support rule-based (movable) holiday dates — nth-weekday-of-month and
  Easter — instead of only fixed `MM-DD` dates.

## 0.2.2

- Add new holiday scenes.

## 0.2.1

- Add the birthday scene.

## 0.2.0

- Replace Home Assistant helper-entity/automation scheduling with a
  self-hosted scheduler (`scheduler.ts`, ticking every 30s) against a JSON
  config, three priority tiers — override beats holiday window beats default
  schedule. HA Core no longer makes any scheduling decisions; this add-on
  does.

## 0.1.4

- Log auth-mismatch diagnostics (header presence, length) without exposing
  the actual token, for debugging trigger-token mismatches.

## 0.1.3

- Move `devices.json`/`holidaySchedule.json`/`calibration/*.json` out of the
  Docker image and into the add-on's persistent config storage, seeded once
  on first run — editable afterward without a rebuild.

## 0.1.2

- No code change — version bump only, to force a rebuild that picks up a
  corrected `devices.json`.

## 0.1.1

- No code change — version bump only, to surface an update prompt in the Home
  Assistant add-on store.

## 0.1.0

- Initial release: the trigger server packaged as a Home Assistant add-on.
