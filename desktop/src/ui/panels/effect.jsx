// The Format panel's Text Effect section: the text's own colour, and the effect's colours and strength (EffectEditor.swift).
import { parseEffect } from "../../core/agents/edits.js";
import { mix, readable } from "../../core/color.js";
import { PRESET_GROUPS, TEXT_PRESETS } from "../../core/effectpresets.js";
import { DEFAULT_INTENSITY, effectAdjusted, effectColors, effectCss, gradientStops, TEXT_EFFECTS } from "../../core/effects.js";
import { spectrumPalettes } from "../../core/styles-data.js";
import { markAttrs, setMark } from "../../editor/commands.js";
import { setSettings } from "../actions/save.js";
import { Icon } from "../icons.jsx";
import { ColorField, cx, IconButton, percent, Segmented, Slider, Switch } from "../widgets.jsx";

const COLOR_NAMES = { glow: "Glow color", shadow: "Shadow color", outline: "Outline color", lift: "Offset color", emboss: "Emboss color", accent: "Accent color" };
const HAS_STRENGTH = ["glow", "shadow", "outline", "lift", "emboss"], FILLS_LETTERS = ["accent", "gradient", "spectrum"];
const MAX_STOPS = 5, STRENGTH_STEP = 0.05, ANGLE_STEP = 15;
const SPEEDS = [{ id: "slow", label: "Slow" }, { id: "normal", label: "Normal" }, { id: "fast", label: "Fast" }];
const DIRECTIONS = [{ id: "forward", label: "→", title: "Forward" }, { id: "backward", label: "←", title: "Backward" }];
/** Only what is set: attributes that are absent stay absent in the file. */
const own = (attrs) => attrs && Object.fromEntries(Object.entries(attrs).filter(([k, v]) => v != null && !k.startsWith("_")));
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const Line = ({ label, children }) => <div className="inline"><span>{label}</span>{children}</div>;
const Auto = ({ onClick }) => <button type="button" className="link" onClick={onClick}>Automatic</button>;

function defaultColor(kind, look) {
  if (kind === "shadow" || kind === "emboss") return "#000000";
  return kind === "lift" ? mix(look.accent, look.textColor, 0.55) : look.accent;
}

/** Drawn as the editor draws the effect; the ones that are many colours show the colours. */
function Sample({ spec, colors }) {
  if (["gradient", "spectrum"].includes(spec.kind)) return <i className="ribbon" style={{ background: `linear-gradient(90deg, ${effectColors(spec, colors).join(",")})` }} />;
  return <span className="aa" style={`color:${colors.text};${effectCss(spec, colors)}`}>Aa</span>;
}

function Presets({ spec, colors, set }) {
  const list = TEXT_PRESETS[spec.kind] ?? [];
  return (
    <div className="presets" style={{ "--sample": colors.page }}>
      <h6>Presets</h6>
      {PRESET_GROUPS.filter((g) => list.some((p) => p.group === g)).map((g) => (
        <section key={g}><small>{g}</small><div className="tiles two">{list.filter((p) => p.group === g).map((p) => {
          const look = parseEffect(p.value), on = same(look, spec);
          return <button key={p.id} type="button" aria-pressed={on} aria-label={`${p.name}, ${g} ${spec.kind} preset`} className={cx("tile preset", on && "on")} onClick={() => set(look)}><Sample spec={look} colors={colors} /><span>{p.name}</span></button>;
        })}</div></section>
      ))}
    </div>
  );
}

function GradientControls({ spec, colors, set, live }) {
  const stops = [...gradientStops(spec, colors)];
  const { at: _at, ...rest } = spec; // positions belong to the stops they were made for
  const write = (next, keep) => ({ ...(keep ? spec : rest), stops: next.join(",") });
  return (
    <>
      {stops.map((c, i) => (
        <Line key={i} label={`Color ${i + 1}`}>
          {stops.length > 2 && <IconButton icon="minusCircle" label={`Remove color ${i + 1}`} onClick={() => set(write(stops.filter((_, k) => k !== i)))} />}
          <ColorField label={`Gradient color ${i + 1} of ${stops.length}`} value={c} onInput={(v) => live(`stop${i}`, write(stops.map((x, k) => (k === i ? v : x)), true))} />
        </Line>
      ))}
      {stops.length < MAX_STOPS && <button type="button" className="link" onClick={() => set(write([...stops, mix(stops.at(-1), colors.accent, 0.5)]))}>Add Color</button>}
      <Slider label="Direction" value={spec.angle ?? 0} max={360} step={ANGLE_STEP} shown={`${spec.angle ?? 0}°`} onInput={(angle) => live("angle", { ...spec, angle })} />
    </>
  );
}

function SpectrumControls({ spec, colors, set, still }) {
  const { palette = spectrumPalettes[0].id, speed = "slow", direction = "forward" } = spec;
  return (
    <>
      <h6>Palette</h6>
      <div className="tiles two palettes">{spectrumPalettes.map((p) => <button key={p.id} type="button" aria-label={`${p.name} palette, ${p.colors.length} colors`} aria-pressed={palette === p.id} className={cx("tile", palette === p.id && "on")} onClick={() => set({ ...spec, palette: p.id })}><Sample spec={{ kind: "spectrum", palette: p.id }} colors={colors} /><span>{p.name}</span></button>)}</div>
      <Line label="Animate"><Switch label="Animate" on={speed !== "still"} onChange={(on) => set({ ...spec, speed: on ? "slow" : "still" })} /></Line>
      {speed !== "still" && <Line label="Speed"><Segmented label="Speed" value={speed} options={SPEEDS} onChange={(v) => set({ ...spec, speed: v })} /></Line>}
      <Line label="Direction"><Segmented label="Direction" value={direction} options={DIRECTIONS} onChange={(v) => set({ ...spec, direction: v })} /></Line>
      {still && <p className="panel-note">Still while Reduce Motion is on.</p>}
    </>
  );
}

function TextColor({ editor, spec, look }) {
  const current = markAttrs(editor.state, "textStyle")?.color, fills = FILLS_LETTERS.includes(spec?.kind);
  return (
    <Line label={fills ? "Plain color (when simplified)" : "Text color"}>
      {current && <Auto onClick={() => editor.setColor("textStyle", null)} />}
      <ColorField label="Text color" value={current ?? look.textColor} onInput={(c) => editor.live("text color", setMark("textStyle", { color: readable(c, look.pageColor) }))} />
    </Line>
  );
}

export function TextEffectEditor({ editor, look, still }) {
  const { state } = editor;
  if (state.selection.empty || !state.doc.textBetween(state.selection.from, state.selection.to, " ").trim()) return <><h5>Text Effect</h5><p className="panel-note">Select text to give it an effect.</p></>;
  const colors = { accent: look.accent, text: look.textColor, page: look.pageColor }, spec = own(markAttrs(state, "effect"));
  const set = (attrs) => editor.exec(setMark("effect", attrs));
  const live = (part, attrs) => editor.live(`effect ${part}`, setMark("effect", attrs));
  const without = (key) => Object.fromEntries(Object.entries(spec).filter(([k]) => k !== key));
  const strength = spec?.intensity ?? DEFAULT_INTENSITY;
  const textColor = <TextColor editor={editor} spec={spec} look={look} />;
  return (
    <>
      <h5>Text Effect</h5>
      <Line label="Effect"><select aria-label="Effect" value={spec?.kind ?? "none"} onChange={(e) => set(e.currentTarget.value === "none" ? null : { kind: e.currentTarget.value, ...(e.currentTarget.value === "spectrum" ? parseEffect("spectrum") : {}) })}><option value="none">None</option>{TEXT_EFFECTS.map((e) => <option key={e.kind} value={e.kind}>{e.name}</option>)}</select></Line>
      {look.plain && spec && <div className="note-box"><p>Your system asks for more contrast, so effects show as one still, readable color.</p><button type="button" className="link" onClick={() => setSettings({ simplifyEffectsWithIncreaseContrast: false })}>Show Full Effects</button></div>}
      {spec && <Presets spec={spec} colors={colors} set={set} />}
      {spec?.kind !== "spectrum" && textColor}
      {COLOR_NAMES[spec?.kind] && <Line label={COLOR_NAMES[spec.kind]}>{spec.color && <Auto onClick={() => set(without("color"))} />}<ColorField label={COLOR_NAMES[spec.kind]} value={spec.color ?? defaultColor(spec.kind, look)} onInput={(color) => live("color", { ...spec, color })} /></Line>}
      {HAS_STRENGTH.includes(spec?.kind) && <Slider label="Strength" value={strength} step={STRENGTH_STEP} shown={percent(strength)} onInput={(intensity) => live("strength", { ...spec, intensity })} />}
      {spec?.kind === "gradient" && <GradientControls spec={spec} colors={colors} set={set} live={live} />}
      {spec?.kind === "spectrum" && <><SpectrumControls spec={spec} colors={colors} set={set} still={still} />{textColor}</>}
      {spec && effectAdjusted(spec, look.pageColor) && <p className="panel-note"><Icon name="info" size={13} /> A color was darkened or lightened so the text stays readable (4.5:1).</p>}
      {spec && spec.kind !== "spectrum" && Object.keys(spec).length > 1 && <button type="button" className="link" onClick={() => set({ kind: spec.kind })}>Reset effect colors</button>}
    </>
  );
}
