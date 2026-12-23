// The web, for the two features that need it: pictures from Openverse and previews of pasted links.
// Both are off until the user turns them on, and the page asks before the first search.
import { net } from "electron";
import { imageSearchURL, imagesFrom, previewFrom, soleURL } from "../src/core/online.js";

const SEARCH_MS = 15_000, PAGE_MS = 10_000, IMAGE_MS = 30_000;
const PAGE_MAX = 400_000, IMAGE_MAX = 40 * 1024 * 1024;
const TEST_SERVER = process.env.DRAFT_OPENVERSE_URL || null; // the tests' own server on this computer
const HEADERS = { "User-Agent": "Draft (local-first notes app)" };

const get = (url, ms) => net.fetch(url, { headers: HEADERS, credentials: "omit", signal: AbortSignal.timeout(ms) });
/** At most `max` bytes of an answer; `whole` refuses a longer one instead of cutting it. */
async function bytes(answer, max, { whole = false } = {}) {
  const parts = [];
  let size = 0;
  for await (const part of answer.body ?? []) {
    parts.push(part);
    size += part.length;
    if (size < max) continue;
    if (whole && size > max) throw new Error("That image is too large.");
    break;
  }
  return Buffer.concat(parts).subarray(0, max);
}

export function onlineCalls() {
  const found = new Set(); // only what the last search answered can be loaded
  const allowed = (url) => typeof url === "string" && (url.startsWith("https://") || (!!TEST_SERVER && url.startsWith(new URL(TEST_SERVER).origin)));
  return {
    searchImages: async (query) => {
      const url = typeof query === "string" && query.length < 200 ? imageSearchURL(query, TEST_SERVER ?? undefined) : null;
      if (!url) throw new Error("Invalid argument");
      const answer = await get(url, SEARCH_MS).catch(() => { throw new Error("Openverse could not be reached."); });
      if (!answer.ok) throw new Error(`Openverse answered ${answer.status}.`);
      const images = imagesFrom(await answer.json(), allowed);
      found.clear();
      for (const i of images) { found.add(i.url); found.add(i.thumbnail); }
      return images;
    },
    webImage: async (url) => {
      if (!found.has(url)) throw new Error("Invalid argument");
      const answer = await get(url, IMAGE_MS);
      if (!answer.ok) throw new Error(`The website answered ${answer.status}.`);
      return bytes(answer, IMAGE_MAX, { whole: true });
    },
    /** Null when the page says nothing about itself or can't be reached: the card then keeps the address. */
    linkPreview: async (address) => {
      const url = typeof address === "string" ? soleURL(address) : null;
      if (!url) throw new Error("Invalid argument");
      const answer = await get(url, PAGE_MS).catch(() => null);
      if (!answer?.ok || !/html|xml/i.test(answer.headers.get("content-type") ?? "")) return null;
      return previewFrom((await bytes(answer, PAGE_MAX)).toString("utf8"), url);
    },
  };
}
