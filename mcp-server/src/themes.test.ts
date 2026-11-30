import { test } from "node:test";
import assert from "node:assert/strict";
import { scenes, findScene, type LedContext } from "./scenes.js";
import { themes, findTheme, resolveTheme, themeBlendAt, themeScene, assertThemeRef, themeLabel, isThemeSpec, type ResolvedTheme } from "./themes.js";

const led: LedContext = { run: "roof", segment: 0, index: 0, deviceIndex: 0, x: 0.5, y: 0.2 };

function solid(name: string, color: [number, number, number]) {
  return { id: name, name, description: "", render: () => color };
}

test("every built-in theme resolves, and its scene ids all exist", () => {
  for (const theme of themes) {
    const resolved = resolveTheme(theme.id);
    assert.equal(resolved.scenes.length, theme.scenes.length);
    assert.equal(resolved.rotateSeconds, theme.rotateMinutes * 60);
  }
});

test("a theme id never collides with a scene id", () => {
  for (const theme of themes) assert.equal(findScene(theme.id), undefined, `"${theme.id}" is both a theme and a scene`);
});

test("the christmas theme rotates through at least four distinct scenes", () => {
  const christmas = findTheme("christmas");
  assert.ok(christmas);
  assert.ok(new Set(christmas.scenes).size >= 4);
});

test("every built-in scene renders valid colors", () => {
  for (const scene of scenes) {
    for (const t of [0, 0.7, 13.3, 250]) {
      for (const x of [0, 0.31, 0.99]) {
        const c = scene.render({ ...led, x, deviceIndex: Math.floor(x * 200) }, t);
        assert.ok(c.length === 3 && c.every((v) => Number.isInteger(v) && v >= 0 && v <= 255), `${scene.id} at t=${t} x=${x}: ${c}`);
      }
    }
  }
});

test("a scene id resolves to a theme of one, so existing schedules play unchanged", () => {
  const resolved = resolveTheme("candy-cane-chase");
  assert.deepEqual(resolved.scenes.map((s) => s.id), ["candy-cane-chase"]);
  assert.equal(themeScene(resolved, 0), findScene("candy-cane-chase"));
});

test("an inline scene spec resolves to a theme of one", () => {
  const resolved = resolveTheme({ name: "Game Day", palette: [[0, 46, 93]], pattern: "solid" });
  assert.equal(resolved.name, "Game Day");
  assert.equal(resolved.scenes.length, 1);
});

test("an inline theme spec mixes scene ids and inline specs and takes its own timing", () => {
  const resolved = resolveTheme({ name: "Mix", scenes: ["ocean-wave", { palette: [[1, 2, 3]], pattern: "solid" }], rotateMinutes: 2, crossfadeSeconds: 1 });
  assert.equal(resolved.name, "Mix");
  assert.equal(resolved.scenes.length, 2);
  assert.equal(resolved.rotateSeconds, 120);
  assert.equal(resolved.crossfadeSeconds, 1);
});

test("resolveTheme rejects unknown ids, at the top level and inside a theme", () => {
  assert.throws(() => resolveTheme("no-such-thing"), /Unknown theme or scene "no-such-thing"/);
  assert.throws(() => resolveTheme({ scenes: ["no-such-scene"] }), /Unknown scene "no-such-scene"/);
});

test("a crossfade is capped at the length of a slot", () => {
  assert.equal(resolveTheme({ scenes: ["ocean-wave", "patriotic-wave"], rotateMinutes: 0.1, crossfadeSeconds: 30 }).crossfadeSeconds, 6);
});

test("themeBlendAt holds each scene for its slot and cycles in order", () => {
  const at = (s: number) => themeBlendAt(3, 300, 3, s);
  assert.deepEqual(at(10), { from: 0, to: 0, mix: 1 });
  assert.deepEqual(at(299), { from: 0, to: 0, mix: 1 });
  assert.deepEqual(at(310), { from: 1, to: 1, mix: 1 });
  assert.deepEqual(at(610), { from: 2, to: 2, mix: 1 });
  assert.deepEqual(at(910), { from: 0, to: 0, mix: 1 });
});

test("themeBlendAt fades in from the previous scene at the start of a slot", () => {
  assert.deepEqual(themeBlendAt(3, 300, 3, 300), { from: 0, to: 1, mix: 0 });
  assert.deepEqual(themeBlendAt(3, 300, 3, 301.5), { from: 0, to: 1, mix: 0.5 });
  assert.deepEqual(themeBlendAt(3, 300, 3, 303), { from: 1, to: 1, mix: 1 });
  // The first slot fades in from the last scene, closing the loop.
  assert.deepEqual(themeBlendAt(3, 300, 3, 900), { from: 2, to: 0, mix: 0 });
});

test("themeBlendAt cuts hard with no crossfade, and never blends a theme of one", () => {
  assert.deepEqual(themeBlendAt(3, 300, 0, 300), { from: 1, to: 1, mix: 1 });
  assert.deepEqual(themeBlendAt(1, 300, 3, 300.5), { from: 0, to: 0, mix: 1 });
});

test("themeBlendAt depends only on the clock, so a restarted stream resumes the same scene", () => {
  const evening = Date.UTC(2026, 11, 1, 2, 17, 40) / 1000;
  assert.deepEqual(themeBlendAt(5, 300, 3, evening), themeBlendAt(5, 300, 3, evening));
  assert.equal(themeBlendAt(5, 300, 3, evening).to, Math.floor(evening / 300) % 5);
});

test("themeScene shows the clock's scene and blends linearly through a crossfade", () => {
  const theme: ResolvedTheme = { name: "RGB", scenes: [solid("red", [200, 0, 0]), solid("blue", [0, 0, 100])], rotateSeconds: 60, crossfadeSeconds: 2 };
  // t=0 is wall-clock second 50, ten seconds before the slot boundary at 60.
  const scene = themeScene(theme, 50);
  assert.equal(scene.name, "RGB");
  assert.deepEqual(scene.render(led, 0), [200, 0, 0]);
  assert.deepEqual(scene.render(led, 9.9), [200, 0, 0]);
  assert.deepEqual(scene.render(led, 11), [100, 0, 50]);
  assert.deepEqual(scene.render(led, 12), [0, 0, 100]);
  assert.deepEqual(scene.render(led, 60), [0, 0, 100]);
  assert.deepEqual(scene.render(led, 72), [200, 0, 0]);
});

test("assertThemeRef accepts ids, scene specs and theme specs", () => {
  assertThemeRef("christmas");
  assertThemeRef({ palette: [[1, 2, 3]], pattern: "solid" });
  assertThemeRef({ name: "Mix", scenes: ["a", { palette: [[1, 2, 3]], pattern: "chase" }], rotateMinutes: 4, crossfadeSeconds: 0 });
});

test("assertThemeRef rejects malformed theme specs", () => {
  assert.throws(() => assertThemeRef(""), /"theme" is required/);
  assert.throws(() => assertThemeRef({ scenes: [] }), /scenes/);
  assert.throws(() => assertThemeRef({ scenes: Array(13).fill("a") }), /scenes/);
  assert.throws(() => assertThemeRef({ scenes: ["a", { palette: [], pattern: "chase" }] }), /theme\.scenes\[1\]\.palette/);
  assert.throws(() => assertThemeRef({ scenes: ["a"], rotateMinutes: 0 }), /rotateMinutes/);
  assert.throws(() => assertThemeRef({ scenes: ["a"], crossfadeSeconds: 31 }), /crossfadeSeconds/);
  assert.throws(() => assertThemeRef({ scenes: ["a"], name: 5 }), /name/);
});

test("themeLabel and isThemeSpec tell the three reference kinds apart", () => {
  assert.equal(themeLabel("christmas"), "christmas");
  assert.equal(themeLabel({ name: "Date Night", palette: [[1, 2, 3]], pattern: "solid" }), "Date Night");
  assert.equal(themeLabel({ name: "Mix", scenes: ["a"] }), "Mix");
  assert.equal(themeLabel({ scenes: ["a", "b"] }), "inline theme (2 scenes)");
  assert.equal(isThemeSpec({ scenes: ["a"] }), true);
  assert.equal(isThemeSpec({ palette: [[1, 2, 3]], pattern: "solid" }), false);
  assert.equal(isThemeSpec("christmas"), false);
});
