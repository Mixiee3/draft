// The bar under a selected picture: its size, caption and description.
import { getState, setState, useStore } from "./store.js";
import { CommitInput, cx, useFloating } from "./widgets.jsx";

const SIZES = [["S", "Small", 0.33], ["M", "Medium", 0.5], ["L", "Large", 0.75], ["Full", "Full width", 1]];
const NEAR = 0.02;

export function ImageBar({ editor }) {
  useStore((s) => s.editorTick);
  const { view, state } = editor, { selection } = state, node = selection.node?.type.name === "image" ? selection.node : null;
  const r = node && view.nodeDOM(selection.from)?.getBoundingClientRect?.();
  const [ref, style] = useFloating(r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null, { side: "bottom", gap: 6 });
  if (!node || !r || getState().menu) return null;
  const set = (name, value) => { if (view.isDestroyed || view.state.doc.nodeAt(selection.from)?.type !== node.type) return; view.dispatch(view.state.tr.setNodeAttribute(selection.from, name, value)); setState((s) => ({ editorTick: s.editorTick + 1 })); };
  const field = (name, label) => <CommitInput value={node.attrs[name] ?? ""} placeholder={label} aria-label={label} onCommit={(text) => { set(name, text.trim() || null); }} />;
  return (
    <div ref={ref} className="table-bar image-bar" style={style} role="toolbar" aria-label="Image options" onMouseDown={(e) => { if (!e.target.closest("input")) e.preventDefault(); }}>
      {SIZES.map(([label, title, width]) => <button key={label} type="button" title={title} aria-label={title} aria-pressed={Math.abs((node.attrs.width || 1) - width) < NEAR} className={cx(Math.abs((node.attrs.width || 1) - width) < NEAR && "on")} onClick={() => set("width", width)}>{label}</button>)}
      {field("caption", "Caption")}{field("alt", "Description for screen readers")}
    </div>
  );
}
