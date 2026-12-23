// What Windows does differently: files held open by other programs, and names it does not allow.
import assert from "node:assert/strict";
import { test } from "node:test";
import { whyEnded } from "../electron/engine.mjs";
import { safeFileName } from "../src/core/markdown.js";
import { replaceFile } from "../src/core/vault.js";

const failing = (times, code) => { let calls = 0; const rename = async () => { if (++calls <= times) throw Object.assign(new Error(code), { code }); }; return { rename, calls: () => calls }; };

test("a file another program holds for a moment is replaced after a short wait", async () => {
  const held = failing(3, "EPERM");
  await replaceFile("a", "b", { rename: held.rename, windows: true });
  assert.equal(held.calls(), 4);
});
test("a file that stays locked, or any other problem, is reported", async () => {
  await assert.rejects(replaceFile("a", "b", { rename: failing(99, "EBUSY").rename, windows: true }), /EBUSY/);
  const gone = failing(99, "ENOENT"), linux = failing(99, "EPERM");
  await assert.rejects(replaceFile("a", "b", { rename: gone.rename, windows: true }), /ENOENT/);
  await assert.rejects(replaceFile("a", "b", { rename: linux.rename, windows: false }), /EPERM/);
  assert.deepEqual([gone.calls(), linux.calls()], [1, 1]);
});
test("exported names are allowed on every system", () => {
  assert.deepEqual(["CON", "nul.txt", "Lpt1", "Console", "Etc...", "a: b?", "...", "ends "].map((n) => safeFileName(n)), ["CON_", "nul.txt_", "Lpt1_", "Console", "Etc", "a- b-", "Untitled", "ends"]);
});
test("a PC without the Visual C++ runtime is told what to install", () => {
  assert.match(whyEnded(0xC0000135, null), /Visual C\+\+ runtime.*https:\/\/aka\.ms/);
  assert.equal(whyEnded(null, "SIGKILL"), "it stopped (SIGKILL)");
});
