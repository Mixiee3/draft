// Node views for blocks that show live or interactive content: images, nested pages and collections.
import { activeViewOf, collectionOf, display, rowsOf, visibleFields } from "../core/collections.js";
import { effectCss } from "../core/effects.js";
import { aspectOf, effectiveCrop } from "../core/cover.js";
import { drawSketch, sketchOf } from "../core/sketch.js";
import { isDark } from "../core/color.js";
import { assetURL, safeColor, schema } from "./schema.js";
import { DOMSerializer } from "prosemirror-model";

const MIN_WIDTH = 0.15, PREVIEW_ROWS = 8, SKETCH_SCALE = 2;

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v != null && v !== false) (k in node && k !== "style" ? (node[k] = v) : node.setAttribute(k, v));
  node.append(...children.filter((c) => c != null));
  return node;
}

class AtomView {
  constructor(node) {
    this.node = node;
    this.dom = DOMSerializer.renderSpec(document, schema.nodes[node.type.name].spec.toDOM(node)).dom;
  }
  selectNode() { this.dom.classList.add("selected"); }
  deselectNode() { this.dom.classList.remove("selected"); }
  ignoreMutation() { return true; }
}

/** Drawn from the strokes, so ink follows the page's text colour and stays sharp. */
function sketchCanvas(sketch, label, ink) {
  const canvas = el("canvas", { width: sketch.w * SKETCH_SCALE, height: sketch.h * SKETCH_SCALE, role: "img", "aria-label": label || "Sketch" });
  drawSketch(canvas.getContext("2d"), sketch, SKETCH_SCALE, ink);
  return canvas;
}

class ImageView extends AtomView {
  constructor(node, view, getPos, host) {
    super(node);
    const box = this.dom.querySelector(".d-image-box"), img = box.querySelector("img");
    img.onerror = () => { box.classList.add("missing"); box.replaceChildren(el("div", { className: "d-missing" }, "Image not found in vault")); };
    const sketch = sketchOf(node.attrs.sketch);
    if (sketch?.strokes.length) img.replaceWith(sketchCanvas(sketch, node.attrs.alt, host.look().text));
    else if (!img.getAttribute("src")) img.onerror();
    this.dom.querySelector(".d-resize")?.addEventListener("pointerdown", (e) => this.resize(e, box, view, getPos));
  }
  resize(event, box, view, getPos) {
    event.preventDefault();
    event.stopPropagation();
    const total = this.dom.getBoundingClientRect().width, start = event.clientX, from = box.getBoundingClientRect().width;
    const center = (this.node.attrs.align ?? "center") === "center" ? 2 : 1;
    let width = from / total;
    const move = (e) => { width = Math.min(1, Math.max(MIN_WIDTH, (from + (e.clientX - start) * center) / total)); box.style.width = `${width * 100}%`; };
    const up = () => {
      removeEventListener("pointermove", move);
      const pos = getPos();
      if (pos != null) view.dispatch(view.state.tr.setNodeAttribute(pos, "width", Math.round(width * 1000) / 1000));
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up, { once: true });
  }
  stopEvent(e) { return e.target instanceof Element && !!e.target.closest(".d-resize"); }
}

/** The cropped part of a cover, filling `box` like a photo. */
async function fillWithCover(box, cover) {
  const img = el("img", { src: assetURL(cover.assetId), alt: "", draggable: false });
  if (!(await img.decode().then(() => true, () => false))) return; // the letter stays
  const aspect = img.naturalWidth / img.naturalHeight, c = effectiveCrop(cover, aspect), shape = aspectOf(c, aspect), { width, height } = box.getBoundingClientRect();
  const w = Math.max(width, height * shape), h = w / shape; // the crop covers the box
  img.style.cssText = `position:absolute;max-width:none;width:${w / c.w}px;left:${(width - w) / 2 - (c.x * w) / c.w}px;top:${(height - h) / 2 - (c.y * h) / c.h}px`;
  box.classList.add("pc-photo");
  box.replaceChildren(img);
}

class PageCardView extends AtomView {
  constructor(node, host) {
    super(node);
    const { docId, title, presentation, size = "medium", preview } = node.attrs;
    const info = host.pageInfo(docId);
    const name = info?.title || title || "Untitled page";
    const isCard = presentation !== "page", shape = isCard ? size ?? "medium" : "page";
    const tint = safeColor(info?.tint) ?? "#d9d4ca";
    const cover = el("span", { className: "pc-cover", style: `background:${tint};color:${isDark(tint) ? "#ffffff" : "#5c5850"}` }, isCard && ["icon", "gallery"].includes(preview) ? name.trim().slice(0, 1).toUpperCase() : "");
    if (isCard && !["icon", "gallery"].includes(preview)) cover.append(el("span", { className: "pc-sheet" }));
    const body = el("span", { className: "pc-body" }, el("b", {}, name), isCard && shape !== "compact" ? el("small", {}, info ? info.excerpt || "Empty page" : "This page is missing") : null);
    this.dom.replaceChildren(el("div", { className: `pc pc-${shape}` }, cover, body, el("span", { className: "pc-go" }, "›")));
    if (isCard && preview === "gallery") host.pageCover(docId).then((c) => { if (c && this.dom.isConnected) fillWithCover(cover, c); });
    this.dom.addEventListener("click", (e) => { if (info) host.openDoc(docId, null, e); });
  }
  stopEvent(e) { return e.type === "click"; }
}

/** A preview of the active view. Fields, filters and boards are edited in the collection's own screen. */
class CollectionView extends AtomView {
  constructor(node, host) {
    super(node);
    const c = collectionOf(node);
    if (!c) return;
    const title = (id) => host.pageInfo(id)?.title || "Untitled";
    const view = activeViewOf(c), rows = rowsOf(c, view, title), fields = visibleFields(c, view);
    const open = () => host.openCollection(node.attrs.id);
    const row = (item) => el("tr", {}, el("td", {}, el("span", { className: "d-doclink", onclick: (e) => { e.stopPropagation(); host.openDoc(item.docId, null, e); } }, title(item.docId))), ...fields.map((f) => el("td", {}, display(c, item, f.id, title))));
    const more = rows.length > PREVIEW_ROWS ? `${rows.length - PREVIEW_ROWS} more` : rows.length ? null : "No items yet";
    this.dom.replaceChildren(el("div", { className: "d-collection", onclick: open },
      el("div", { className: "d-collection-head" }, el("b", {}, c.name || "Collection"), el("small", {}, `${c.items.length} item${c.items.length === 1 ? "" : "s"} · ${view.name}`), el("button", { type: "button", className: "d-collection-open" }, "Open")),
      el("table", {}, el("tbody", {}, el("tr", {}, ...["Name", ...fields.map((f) => f.name)].map((n) => el("th", {}, n))), ...rows.slice(0, PREVIEW_ROWS).map(row))),
      more && el("small", { className: "d-collection-more" }, more)));
  }
  stopEvent(e) { return e.type === "click"; }
}

export const nodeViews = (host) => ({
  image: (n, view, getPos) => new ImageView(n, view, getPos, host),
  pageCard: (n) => new PageCardView(n, host),
  collection: (n) => new CollectionView(n, host),
});

/** Effects depend on the page's colours, so they are drawn with the current look. */
export const markViews = (host) => ({
  effect: (mark) => ({ dom: el("span", { className: `d-fx d-fx-${mark.attrs.kind ?? "accent"}`, style: effectCss(mark.attrs, host.look()) }) }),
});
