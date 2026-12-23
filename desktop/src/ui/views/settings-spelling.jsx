// Settings › Editor › Spelling.
import { useSettings, useStore } from "../store.js";
import { chooseSpelling, languageName, setSpellingOn } from "../actions/spelling.js";
import { matchLanguage } from "../../core/spelling.js";
import { Switch } from "../widgets.jsx";

const byName = (a, b) => languageName(a).localeCompare(languageName(b));
export function SpellingOptions() {
  const spelling = useStore((s) => s.spelling), { spellingLanguage } = useSettings();
  if (!spelling) return null;
  const { on, using, installed, available } = spelling, chosen = (spellingLanguage && matchLanguage(spellingLanguage, installed)) || "";
  const missing = available.filter((l) => !installed.includes(l)).sort(byName);
  const names = using.map(languageName).join(" and ");
  return (
    <>
      <h5>Spelling</h5>
      <div className="sheet">
        <div className="option"><div><b>Check spelling</b><p>{on && names ? `Checks ${names} on this computer. Right-click a word for suggestions.` : "Off"}</p></div><Switch label="Check spelling" on={on} onChange={setSpellingOn} /></div>
        <div className="option">
          <div><b>Spelling language</b><p>Automatic accepts words of your system’s language and English.</p></div>
          <select value={chosen} aria-label="Spelling language" disabled={!on} onChange={(e) => { const { value } = e.currentTarget; e.currentTarget.value = chosen; chooseSpelling(value); }}>
            <option value="">Automatic</option>
            {[...installed].sort(byName).map((l) => <option key={l} value={l}>{languageName(l)}</option>)}
            <optgroup label="Download">{missing.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}</optgroup>
          </select>
        </div>
      </div>
    </>
  );
}
