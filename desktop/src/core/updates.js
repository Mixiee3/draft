// Which published release is newer than this app. Linux and Windows have their own release tags beside the Mac's.
const PAGES = "https://github.com/Mixiee3/draft/releases/";
const PREFIX = { linux: "linux-v", win32: "windows-v" };

const numbers = (version) => (/^\d+\.\d+\.\d+$/.test(version) ? version.split(".").map(Number) : null);
function isNewer(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

/** The newest release for this system that is newer than `current`, or null. `releases` is GitHub's list. */
export function newerRelease(releases, platform, current) {
  const prefix = PREFIX[platform];
  if (!prefix || !Array.isArray(releases)) return null;
  return releases
    .filter((r) => r && !r.draft && typeof r.tag_name === "string" && r.tag_name.startsWith(prefix) && String(r.html_url).startsWith(PAGES))
    .map((r) => ({ version: r.tag_name.slice(prefix.length), url: r.html_url }))
    .filter((r) => isNewer(r.version, current))
    .reduce((best, r) => (!best || isNewer(r.version, best.version) ? r : best), null);
}
