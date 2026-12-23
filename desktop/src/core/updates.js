// Which published release is newer than this app. Linux and Windows have their own release tags beside the Mac's.
const REPO = "https://github.com/Mixiee3/draft/releases/";
export const FILES = `${REPO}download/`;
const PREFIX = { linux: "linux-v", win32: "windows-v" };
const INSTALLER = { linux: /^Draft-Installer-[\w.-]+\.AppImage$/, win32: /^Draft-Setup-[\w.-]+\.exe$/ };
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-(?:beta|dev)\.(\d+))?$/, NOTES_SHOWN = 20;

/** Comparable numbers; a finished version comes after its betas. */
const numbers = (version) => { const m = VERSION.exec(version); return m && [m[1], m[2], m[3], m[4] ?? Infinity].map(Number); };
function isNewer(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}
const isBeta = (version) => version.includes("-");
/** The list items of a release's description, without their Markdown. */
const notesOf = (body) => (typeof body === "string" ? body.split(/\r?\n/) : []).flatMap((l) => /^\s*[-*]\s+(.+)$/.exec(l)?.[1] ?? []).map((l) => l.replace(/\*\*|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim()).slice(0, NOTES_SHOWN);

/** The installer for this system: only from this repository, and only with the checksum it is compared to. */
function installerOf(assets, platform, files) {
  const a = (Array.isArray(assets) ? assets : []).find((x) => INSTALLER[platform].test(x?.name));
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(a?.digest)?.[1];
  if (!sha256 || !Number.isSafeInteger(a.size) || a.size <= 0 || !String(a.browser_download_url).startsWith(files)) return null;
  return { name: a.name, size: a.size, sha256, url: a.browser_download_url };
}

/** The newest release for this system that is newer than `current`, or null. `releases` is GitHub's list. */
export function newerRelease(releases, platform, current, { channel = "stable", skipped = null, files = FILES } = {}) {
  const prefix = PREFIX[platform];
  if (!prefix || !Array.isArray(releases)) return null;
  const best = releases
    .filter((r) => r && !r.draft && typeof r.tag_name === "string" && r.tag_name.startsWith(prefix) && String(r.html_url).startsWith(REPO))
    .map((r) => ({ version: r.tag_name.slice(prefix.length), release: r }))
    .filter((r) => isNewer(r.version, current) && (channel !== "stable" || !isBeta(r.version)))
    .reduce((top, r) => (!top || isNewer(r.version, top.version) ? r : top), null);
  if (!best || best.version === skipped) return null;
  const { release: r, version } = best;
  return { version, url: r.html_url, date: String(r.published_at ?? "").slice(0, 10), notes: notesOf(r.body), file: installerOf(r.assets, platform, files) };
}
