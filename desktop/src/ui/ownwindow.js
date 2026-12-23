// A second window drawn by this page's code, so it shows the same state (electron/ownwindows.mjs allows it by name).
import { render } from "preact";

/** Opens the window called `name` and draws `content(page)` in it. Null when it can't be opened. */
export function openOwnWindow({ name, title, content, closed = () => {} }) {
  const own = window.open("about:blank", name);
  if (!own) return null;
  const page = own.document;
  page.title = title;
  page.documentElement.lang = document.documentElement.lang;
  for (const { href } of document.querySelectorAll("link[rel=stylesheet]")) page.head.append(Object.assign(page.createElement("link"), { rel: "stylesheet", href }));
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    removeEventListener("pagehide", end);
    render(null, page.body);
    own.close();
  };
  own.addEventListener("pagehide", () => { if (ended) return; ended = true; removeEventListener("pagehide", end); closed(); }); // the person closed it
  addEventListener("pagehide", end);
  render(content(page), page.body);
  return { window: own, close: end };
}
