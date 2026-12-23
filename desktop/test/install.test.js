// Installing, updating and removing Draft in a throwaway home folder.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test as nodeTest } from "node:test";
import { cleanEnv, install, installedVersion, isRunning, places, uninstall } from "../electron/install.mjs";

const test = (name, run) => nodeTest(name, { skip: process.platform !== "linux" && "the Linux installer" }, run);
const root = mkdtempSync(path.join(os.tmpdir(), "draft-install-"));
after(() => rmSync(root, { recursive: true, force: true }));
/** Looks like the packed app; the archive is a folder here, as Electron shows it. */
function packed(name, version) {
  const dir = path.join(root, name);
  for (const d of ["resources/app.asar", "resources/engine", "usr/lib"]) mkdirSync(path.join(dir, d), { recursive: true });
  writeFileSync(path.join(dir, "draft"), "#!/bin/sh\n"); chmodSync(path.join(dir, "draft"), 0o755);
  writeFileSync(path.join(dir, "resources/app.asar/package.json"), JSON.stringify({ version }));
  writeFileSync(path.join(dir, "resources/engine/lib.so.1"), "x".repeat(1000)); symlinkSync("lib.so.1", path.join(dir, "resources/engine/lib.so"));
  for (const f of ["AppRun", "draft.desktop", ".DirIcon", "usr/lib/x.so"]) writeFileSync(path.join(dir, f), "");
  return dir;
}
const home = (name) => places(path.join(root, name), path.join(root, name, "share"));

test("installs the app without the AppImage's own files, then updates it", async () => {
  const where = home("a"), seen = [];
  assert.equal(installedVersion(where), null);
  await install({ source: packed("one", "1.0.0"), where, onProgress: (p) => seen.push(p) });
  assert.equal(installedVersion(where), "1.0.0");
  assert.deepEqual(readdirSync(where.target).sort(), ["draft", "draft-launch", "resources"]);
  assert.ok(statSync(where.launcher).mode & 0o100 && statSync(path.join(where.target, "draft")).mode & 0o100);
  assert.ok(lstatSync(path.join(where.target, "resources/engine/lib.so")).isSymbolicLink());
  assert.ok(seen.at(-1) === 1 && seen.every((p, i) => i === 0 || p >= seen[i - 1]));
  assert.match(readFileSync(where.entry, "utf8"), /Exec=".*\/draft-launch" %u\n[^]*MimeType=x-scheme-handler\/draft;\n[^]*Exec=".*\/draft-launch" --uninstall/);
  assert.ok(existsSync(where.icon));
  writeFileSync(path.join(where.target, "leftover"), "");
  await install({ source: packed("two", "2.0.0"), where });
  assert.equal(installedVersion(where), "2.0.0");
  assert.ok(!existsSync(path.join(where.target, "leftover")));
  assert.deepEqual(readdirSync(path.dirname(where.target)), ["draft"]);
});
test("a failed copy leaves the installed version as it was", async () => {
  const where = home("b"), broken = packed("broken", "2.0.0");
  await install({ source: packed("good", "1.0.0"), where });
  chmodSync(path.join(broken, "resources/engine/lib.so.1"), 0);
  await assert.rejects(install({ source: broken, where }), /EACCES/);
  assert.equal(installedVersion(where), "1.0.0");
  assert.deepEqual(readdirSync(path.dirname(where.target)), ["draft"]);
});
test("an update that was cut off does not lose the old version", async () => {
  const where = home("c");
  await install({ source: packed("c1", "1.0.0"), where });
  renameSync(where.target, `${where.target}.old`);
  await assert.rejects(install({ source: path.join(root, "nothing"), where }), /incomplete/);
  assert.ok(existsSync(`${where.target}.old`));
  await install({ source: packed("c2", "2.0.0"), where });
  assert.equal(installedVersion(where), "2.0.0");
});
test("a folder that is not Draft is neither replaced nor removed", async () => {
  const where = home("d");
  mkdirSync(where.target, { recursive: true }); writeFileSync(path.join(where.target, "mine.txt"), "keep");
  await assert.rejects(install({ source: packed("d1", "1.0.0"), where }), /is not Draft/);
  await assert.rejects(uninstall({ where }), /is not Draft/);
  assert.equal(readFileSync(path.join(where.target, "mine.txt"), "utf8"), "keep");
});
test("removing keeps the notes, and nothing happens while Draft is open", async () => {
  const where = home("e"), note = path.join(where.vault, "library.json");
  await install({ source: packed("e1", "1.0.0"), where });
  mkdirSync(where.vault, { recursive: true }); writeFileSync(note, "{}");
  const program = path.join(where.target, "draft");
  rmSync(program); copyFileSync(process.execPath, program); chmodSync(program, 0o755);
  // Started by another process that ends at once, so it is not a child of this one.
  const pid = await new Promise((ok) => { let out = ""; const sh = spawn("sh", ["-c", `"${program}" -e "setTimeout(() => {}, 30000)" >/dev/null 2>&1 & echo $!`]); sh.stdout.on("data", (d) => { out += d; }); sh.on("close", () => ok(Number(out))); });
  try {
    assert.ok(isRunning(where));
    await assert.rejects(uninstall({ where }), /Draft is open/);
    await assert.rejects(install({ source: path.join(root, "one"), where }), /Draft is open/);
  } finally { process.kill(pid); }
  while (isRunning(where)) await new Promise((r) => setTimeout(r, 20));
  await uninstall({ where });
  assert.ok(!existsSync(where.target) && !existsSync(where.entry) && !existsSync(where.icon) && existsSync(note));
});
test("the started app sees nothing of the AppImage", () => {
  const env = cleanEnv({ HOME: "/h", APPDIR: "/tmp/.mount_x", APPIMAGE: "/d/Draft.AppImage", ARGV0: "x", OWD: "/", PATH: "/tmp/.mount_x:/tmp/.mount_x/usr/sbin:/usr/bin", LD_LIBRARY_PATH: "/tmp/.mount_x/usr/lib", EMPTY: "a::b" });
  assert.deepEqual(env, { HOME: "/h", PATH: "/usr/bin", EMPTY: "a::b" });
  assert.deepEqual(cleanEnv({ A: "1" }), { A: "1" });
});
test("paths with special characters stay whole in the launcher entry", async () => {
  const where = home('f $x "q" 100%');
  await install({ source: packed("f1", "1.0.0"), where });
  assert.match(readFileSync(where.entry, "utf8"), /f \\\\\$x \\\\"q\\\\" 100%%/);
});

test("the desktop is told that Draft opens draft:// links, and that it no longer does", async () => {
  const where = home("links"), calls = path.join(root, "calls"), bin = path.join(root, "bin"), { PATH } = process.env;
  mkdirSync(bin);
  writeFileSync(path.join(bin, "update-desktop-database"), `#!/bin/sh\necho "$@" >> "${calls}"\n`); chmodSync(path.join(bin, "update-desktop-database"), 0o755);
  process.env.PATH = `${bin}:${PATH}`;
  try {
    await install({ source: packed("links-app", "1.0.0"), where });
    await uninstall({ where });
  } finally { process.env.PATH = PATH; }
  assert.deepEqual(readFileSync(calls, "utf8").trim().split("\n"), [path.dirname(where.entry), path.dirname(where.entry)]);
});
