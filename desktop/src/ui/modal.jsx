// A dialog over the page: keeps the keyboard inside and gives the focus back when it closes.
import { useEffect, useRef } from "preact/hooks";
import { cx } from "./widgets.jsx";

export function Modal({ children, close, className, label }) {
  const ref = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    if (!ref.current.contains(document.activeElement)) (ref.current.querySelector("input,[data-first]") ?? ref.current).focus();
    return () => before instanceof HTMLElement && before.isConnected && before.focus({ preventScroll: true });
  }, []);
  const keys = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); return; }
    if (e.key !== "Tab") return;
    const all = [...ref.current.querySelectorAll("button:not(:disabled),input,select,textarea,[tabindex='0']")];
    const edge = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === edge || document.activeElement === ref.current) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
  };
  return <div className="shade" onPointerDown={(e) => e.target === e.currentTarget && close()}><div ref={ref} tabIndex={-1} className={cx("modal", className)} role="dialog" aria-modal="true" aria-label={label} onKeyDown={keys}>{children}</div></div>;
}
