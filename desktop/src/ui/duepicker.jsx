// A month to pick a due date from, with an optional time (Planner.swift, `DuePicker`).
import { useState } from "preact/hooks";
import { addDays, isDay, startOfWeek } from "../core/days.js";
import { useSettings } from "./store.js";
import { cx, IconButton, Popover, Switch } from "./widgets.jsx";

const WEEKS = 6, NOON = "12:00";
const first = (day) => `${day.slice(0, 7)}-01`;
const nextMonth = (month, step) => first(addDays(month, step > 0 ? 31 : -1));
const local = (day) => new Date(`${day}T12:00`);

export function DuePicker({ rect, due, today, onSet, close }) {
  const { weekStart } = useSettings(), start = isDay(due?.slice(0, 10) ?? "") ? due.slice(0, 10) : today;
  const [day, setDay] = useState(start), [month, setMonth] = useState(first(start)), [time, setTime] = useState(due?.length > 10 ? due.slice(11, 16) : null);
  const from = startOfWeek(month, weekStart), days = Array.from({ length: WEEKS * 7 }, (_, i) => addDays(from, i));
  const set = (value) => { close(); onSet(value); };
  return (
    <Popover rect={rect} close={close} className="due-picker" label="Due date">
      <div className="due-head"><b>{local(month).toLocaleDateString([], { month: "long", year: "numeric" })}</b><IconButton icon="back" label="Previous month" onClick={() => setMonth(nextMonth(month, -1))} /><IconButton icon="forward" label="Next month" onClick={() => setMonth(nextMonth(month, 1))} /></div>
      <div className="due-grid">{days.slice(0, 7).map((d) => <small key={d}>{local(d).toLocaleDateString([], { weekday: "narrow" })}</small>)}
        {days.map((d) => <button key={d} type="button" data-day={d} aria-label={local(d).toLocaleDateString([], { dateStyle: "full" })} aria-pressed={d === day} className={cx(d === day && "on", d === today && "today", d.slice(0, 7) !== month.slice(0, 7) && "other")} onClick={() => setDay(d)}>{Number(d.slice(8))}</button>)}</div>
      <div className="due-time"><span>Time</span><Switch label="Time" on={time !== null} onChange={(on) => setTime(on ? NOON : null)} />{time !== null && <input type="time" aria-label="Time" value={time} onInput={(e) => setTime(e.currentTarget.value || NOON)} />}</div>
      <div className="buttons">{due && <button type="button" className="button danger" onClick={() => set(null)}>Remove Date</button>}<button type="button" className="button primary" onClick={() => set(time === null ? day : `${day}T${time}`)}>Set</button></div>
    </Popover>
  );
}
