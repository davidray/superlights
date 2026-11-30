import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// These exercise the real on-disk read/write path (loadConfig's legacy-shape
// migration, setDefaultSchedule's per-device upsert), so unlike
// holidaySchedule.test.ts they need a real config file. CONFIG_PATH is resolved from
// the env at module load, hence the dynamic import after pointing it at a temp file
// -- this works because the node:test runner gives each test file its own process.
const dir = mkdtempSync(join(tmpdir(), "superlights-schedule-"));
const configPath = join(dir, "holidaySchedule.json");
process.env.WLED_HOLIDAY_SCHEDULE_CONFIG = configPath;
const { loadConfig, setDefaultSchedule, removeDefaultSchedule, upsertWindow, migrateConfig } = await import("./holidaySchedule.js");

// The oldest shape on disk: one singular defaultSchedule, naming what to play as `scene`.
const legacyDefault = { onTime: "dusk", offTime: "22:15", device: "eaves", scene: "warm-white", enabled: true };
const migratedDefault = { onTime: "dusk", offTime: "22:15", device: "eaves", theme: "warm-white", enabled: true };

function writeLegacyConfig(): void {
  writeFileSync(configPath, JSON.stringify({ location: null, defaultSchedule: legacyDefault, windows: [], overrides: [] }));
}

test("loadConfig migrates the legacy singular defaultSchedule into defaultSchedules", () => {
  writeLegacyConfig();
  const config = loadConfig();
  assert.deepEqual(config.defaultSchedules, [migratedDefault]);
  assert.equal("defaultSchedule" in config, false);
});

test("loadConfig treats a legacy defaultSchedule: null as no defaults", () => {
  writeFileSync(configPath, JSON.stringify({ location: null, defaultSchedule: null, windows: [], overrides: [] }));
  assert.deepEqual(loadConfig().defaultSchedules, []);
});

test("the first write after migration persists the new shape and drops the legacy key", () => {
  writeLegacyConfig();
  setDefaultSchedule({ onTime: "17:00", offTime: "21:00", device: "dragon-lamp", theme: "dragon-fire", enabled: true });
  const onDisk = JSON.parse(readFileSync(configPath, "utf-8"));
  assert.equal("defaultSchedule" in onDisk, false);
  assert.equal(onDisk.defaultSchedules.length, 2);
  assert.deepEqual(onDisk.defaultSchedules[0], migratedDefault);
});

test("setDefaultSchedule upserts by device instead of appending duplicates", () => {
  writeLegacyConfig();
  setDefaultSchedule({ ...migratedDefault, offTime: "23:00" });
  const config = loadConfig();
  assert.equal(config.defaultSchedules.length, 1);
  assert.equal(config.defaultSchedules[0].offTime, "23:00");
});

test("removeDefaultSchedule removes only the named device's default", () => {
  writeLegacyConfig();
  setDefaultSchedule({ onTime: "17:00", offTime: "21:00", device: "dragon-lamp", theme: "dragon-fire", enabled: true });
  const config = removeDefaultSchedule("eaves");
  assert.deepEqual(config.defaultSchedules.map((d) => d.device), ["dragon-lamp"]);
});

// Themes replaced the per-rule `scene` field with `theme`. A running add-on's stored
// schedule still has `scene` on every rule, and a not-yet-restarted MCP server still
// sends it, so both paths have to carry the value over.

const sceneWindow = { id: "christmas", name: "Christmas", seasonStart: "11-20", seasonEnd: "01-05", onTime: "dusk", offTime: "23:00", device: "eaves", scene: "candy-cane-chase", enabled: true };
const inlineSpec = { name: "Game Day", palette: [[0, 46, 93], [255, 255, 255]], pattern: "chase" };
const sceneOverride = { id: "game", name: "Game", date: "2026-09-05", recurring: false, onTime: "dusk", offTime: "22:15", device: "eaves", scene: inlineSpec, enabled: true };

test("loadConfig renames a stored rule's scene to theme, for ids and inline specs alike", () => {
  writeFileSync(configPath, JSON.stringify({ location: null, defaultSchedules: [legacyDefault], windows: [sceneWindow], overrides: [sceneOverride] }));
  const config = loadConfig();
  assert.equal(config.defaultSchedules[0].theme, "warm-white");
  assert.equal(config.windows[0].theme, "candy-cane-chase");
  assert.deepEqual(config.overrides[0].theme, inlineSpec);
  for (const rule of [config.defaultSchedules[0], config.windows[0], config.overrides[0]]) {
    assert.equal("scene" in rule, false);
  }
});

test("a rule written with the old scene field is stored as theme", () => {
  writeFileSync(configPath, JSON.stringify({ location: null, defaultSchedules: [], windows: [], overrides: [] }));
  upsertWindow(sceneWindow as never);
  const onDisk = JSON.parse(readFileSync(configPath, "utf-8"));
  assert.equal(onDisk.windows[0].theme, "candy-cane-chase");
  assert.equal("scene" in onDisk.windows[0], false);
});

test("migrateConfig leaves an already-current config alone and prefers theme over a stray scene", () => {
  const current = { location: null, defaultSchedules: [migratedDefault], windows: [], overrides: [] };
  assert.deepEqual(migrateConfig(current), current);
  const both = { ...current, defaultSchedules: [{ ...migratedDefault, scene: "old" }] };
  assert.deepEqual(migrateConfig(both as never).defaultSchedules, [migratedDefault]);
});
