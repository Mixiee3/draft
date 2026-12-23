// Fetches llama.cpp's server, the Assistant's local engine, for packaging: into vendor/engine/, or with --win into vendor/engine-win/.
// The release is pinned and checked against its published SHA-256 before anything is unpacked.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RELEASE = "b13633";
const ENGINES = {
  linux: { file: `llama-${RELEASE}-bin-ubuntu-vulkan-x64.tar.gz`, sha256: "028785585f9eb98dbe6c2c2347e9d95c3b4e75e68d627635f74823b207416d98", folder: "engine", server: "llama-server", wanted: /^(llama-server|lib.+\.so(\.\d+)*|LICENSE.*)$/ },
  win: { file: `llama-${RELEASE}-bin-win-vulkan-x64.zip`, sha256: "f6ce1b9f69592c7b8e172fc2fd4538ab7df3b3922b87c2a76699fd41f27ae5dc", folder: "engine-win", server: "llama-server.exe", wanted: /^(llama-server\.exe|llama-server-impl\.dll|(llama|llama-common|mtmd|libomp|ggml|ggml-base|ggml-vulkan|ggml-cpu-.+)\.dll|LICENSE.*)$/ },
};
/** The server, its libraries and the licences; the release's other programs are left out. */
const ENGINE = ENGINES[process.argv.includes("--win") ? "win" : "linux"];
const vendor = path.join(path.dirname(fileURLToPath(import.meta.url)), "../vendor"), target = path.join(vendor, ENGINE.folder);

const marker = path.join(target, "VERSION");
if (existsSync(marker) && readFileSync(marker, "utf8") === ENGINE.sha256) { console.log(`engine ${RELEASE} is ready`); process.exit(0); }

const response = await fetch(`https://github.com/ggml-org/llama.cpp/releases/download/${RELEASE}/${ENGINE.file}`);
if (!response.ok) throw new Error(`The engine download answered HTTP ${response.status}.`);
const data = Buffer.from(await response.arrayBuffer());
if (createHash("sha256").update(data).digest("hex") !== ENGINE.sha256) throw new Error("The engine does not match its published checksum.");

mkdirSync(vendor, { recursive: true });
const work = mkdtempSync(path.join(vendor, "unpack-")), out = path.join(work, "out"), archive = path.join(work, ENGINE.file);
mkdirSync(out);
writeFileSync(archive, data);
// GNU tar cannot read zip files; the tar of Windows and macOS can.
if (ENGINE.file.endsWith(".zip") && process.platform === "linux") execFileSync("unzip", ["-q", archive, "-d", work]);
else execFileSync("tar", ["-xf", archive, "-C", work]);
const inner = readdirSync(work, { recursive: true }).filter((f) => !f.startsWith("out") && ENGINE.wanted.test(path.basename(f)));
if (!inner.some((f) => path.basename(f) === ENGINE.server)) throw new Error(`The archive holds no ${ENGINE.server}.`);
for (const f of inner) renameSync(path.join(work, f), path.join(out, path.basename(f)));
// The Windows release comes without llama.cpp's own licence.
copyFileSync(path.join(vendor, "../assets/licenses/llama.cpp.txt"), path.join(out, "LICENSE"));
writeFileSync(path.join(out, "VERSION"), ENGINE.sha256);
rmSync(target, { recursive: true, force: true });
renameSync(out, target);
rmSync(work, { recursive: true, force: true });
console.log(`engine ${RELEASE} fetched`);
