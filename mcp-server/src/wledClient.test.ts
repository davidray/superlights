import { test } from "node:test";
import assert from "node:assert/strict";
import { liveStreamStatus } from "./wledClient.js";

test("liveStreamStatus reports protocol and sender while a stream is active", () => {
  assert.deepEqual(liveStreamStatus({ live: true, lm: "DDP", lip: "192.168.1.20" }), {
    active: true,
    protocol: "DDP",
    source: "192.168.1.20",
  });
});

test("liveStreamStatus is inactive when WLED is not in realtime mode", () => {
  assert.deepEqual(liveStreamStatus({ live: false, lm: "", lip: "" }), { active: false });
});

test("liveStreamStatus is inactive for firmware that omits the live fields", () => {
  assert.deepEqual(liveStreamStatus({}), { active: false });
});

test("liveStreamStatus omits protocol and sender when WLED leaves them empty", () => {
  assert.deepEqual(liveStreamStatus({ live: true, lm: "", lip: "" }), { active: true });
});
