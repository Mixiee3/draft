// Tasks, the calendar agenda and one tag's blocks, all read from the vault index.
import { useEffect, useRef, useState } from "preact/hooks";
import { setTaskChecked, setTaskDue } from "../../core/blocks.js";
import { addDays, chipLabel, dayLabel, dayTitle } from "../../core/days.js";
import { liveDocs, titleOf } from "../../core/library.js";
import { TAG_PALETTE, tagColor } from "../../core/tags.js";
import { allTasks, tagged, taskBucket } from "../../core/vaultindex.js";
import { getState, setState, useStore } from "../store.js";
import { openMenu, prompt, toast } from "../actions/feedback.js";
import * as A from "../actions/library.js";
import { setSettings } from "../actions/save.js";
import { goBack, openDoc } from "../actions/tabs.js";
import { readDate } from "../toolbar.jsx";
import { Icon } from "../icons.jsx";
import { Checkbox, cx, IconButton, Segmented, Swatches } from "../widgets.jsx";

const PAST_DAYS = 7, FUTURE_DAYS = 30;
const BUCKETS = [["inbox", "Inbox"], ["today", "Today"], ["upcoming", "Upcoming"], ["overdue", "Overdue"], ["completed", "Completed"]];
const EMPTY = { inbox: "Tasks without a date appear here. Type [] and a space in any document.", today: "Nothing due today.", upcoming: "Give a task a date by typing @ in it.", overdue: "Nothing is late.", completed: "Finished tasks appear here." };

const setDue = async (doc, id, due) => A.changeContent(doc, (root) => setTaskDue(root, id, due, due ? chipLabel(due, A.todayKey()) : ""));
async function askDate(doc, id) {
  const text = await prompt({ title: "Due Date", text: "For example: tomorrow, friday 14:00, 12 nov, in 2 weeks", placeholder: "When?", action: "Set" });
  if (!text) return;
  const due = readDate(text);
  if (due) setDue(doc, id, due); else toast(`“${text}” is not a date Draft understands.`);
}
function dueMenu(doc, task) {
  const today = A.todayKey();
  const pick = (label, due) => ({ label, hint: due ? chipLabel(due, today) : "", checked: task.due === due, run: () => setDue(doc, task.block, due) });
  return [pick("Today", today), pick("Tomorrow", addDays(today, 1)), pick("Next Week", readDate("next week")), "-", { label: "Pick a Date…", icon: "calendar", run: () => askDate(doc, task.block) }, { label: "Remove Date", icon: "close", disabled: !task.due, run: () => setDue(doc, task.block, null) }];
}

function TaskRow({ doc, task }) {
  const lib = useStore((s) => s.library), today = A.todayKey(), bucket = taskBucket(task, today);
  const toggle = async (checked) => {
    if (!(await A.changeContent(doc, (root) => setTaskChecked(root, task.block, checked)))) return;
    if (checked) toast("Task completed", { label: "Undo", run: () => A.changeContent(doc, (root) => setTaskChecked(root, task.block, false)) });
  };
  return (
    <div className="task">
      <Checkbox checked={task.checked} label={task.text || "Empty task"} onChange={toggle} />
      <button type="button" className="task-text" onClick={() => openDoc(doc, task.block)}><span className={cx(task.checked && "done")}>{task.text || "Empty task"}</span><small>{titleOf(lib.docs[doc])}</small></button>
      <button type="button" className={cx("due", bucket === "overdue" && "late")} onClick={(e) => openMenu(e.currentTarget, dueMenu(doc, task))}>{task.due ? <>{dayLabel(task.due, today)}{task.due.length > 10 && ` ${task.due.slice(11)}`}</> : <Icon name="calendar" size={14} />}</button>
    </div>
  );
}
const useTasks = () => { const index = useStore((s) => s.index), lib = useStore((s) => s.library); return allTasks(index, new Set(liveDocs(lib).map((m) => m.id))); };
const Head = ({ icon, title, children }) => <header className="lib-head"><IconButton icon="back" className="round" label="Back (Ctrl+[)" onClick={goBack} /><Icon name={icon} size={18} /><h1>{title}</h1><span className="spacer" />{children}</header>;

export function TasksScreen() {
  const bucket = useStore((s) => s.tasksBucket), tasks = useTasks(), today = A.todayKey();
  const by = Object.fromEntries(BUCKETS.map(([id]) => [id, tasks.filter(({ task }) => taskBucket(task, today) === id)]));
  const shown = [...by[bucket]].sort((a, b) => (a.task.due ?? "").localeCompare(b.task.due ?? ""));
  return (
    <div className="library">
      <Head icon="tasks" title="Tasks"><Segmented label="Tasks" value={bucket} options={BUCKETS.map(([id, label]) => ({ id, label, count: id === "completed" ? 0 : by[id].length }))} onChange={(b) => setState({ tasksBucket: b })} /></Head>
      <div className="lib-scroll narrow">{bucket !== "completed" && <AddTask day={today} label={bucket === "inbox" ? "Add a task to today’s note" : "Add Task"} />}{shown.length ? <div className="sheet">{shown.map((t) => <TaskRow key={`${t.doc}${t.task.block}`} {...t} />)}</div> : <div className="empty-state"><Icon name="tasks" size={28} /><p>{EMPTY[bucket]}</p></div>}</div>
    </div>
  );
}

function AddTask({ day, label = "Add Task" }) {
  const [value, setValue] = useState("");
  const add = async (e) => { e.preventDefault(); const text = value.trim(); if (!text) return; setValue(""); await A.addTask(day, text); };
  return <form className="add-task" onSubmit={add}><Icon name="plus" size={14} /><input value={value} placeholder={label} aria-label={label} onInput={(e) => setValue(e.currentTarget.value)} /></form>;
}

function Day({ day, today, tasks, note, filter }) {
  const isToday = day === today;
  return (
    <section className={cx("day", isToday && "today")} id={isToday ? "calendar-today" : undefined}>
      <h2>{dayTitle(day)}{isToday && <em>Today</em>}</h2>
      {filter !== "tasks" && (note ? <button type="button" className="day-note" onClick={() => openDoc(note.id)}><Icon name="doc" size={14} /> {note.excerpt.slice(0, 80) || titleOf(note)}</button> : <button type="button" className="day-note faint" onClick={() => A.openDaily(day)}><Icon name="circlePlus" size={14} /> Create Daily Note</button>)}
      {filter !== "notes" && tasks.map((t) => <TaskRow key={`${t.doc}${t.task.block}`} {...t} />)}
      {filter !== "notes" && <AddTask day={day} />}
    </section>
  );
}
export function CalendarScreen() {
  const lib = useStore((s) => s.library), today = A.todayKey(), scroller = useRef(null);
  const { calendarFilter: filter, calendarShowCompleted: completed } = lib.settings;
  const tasks = useTasks().filter(({ task }) => task.due && (completed || !task.checked));
  const notes = new Map(liveDocs(lib).filter((m) => m.dailyDate).map((m) => [m.dailyDate, m]));
  const toToday = (behavior) => scroller.current.querySelector("#calendar-today")?.scrollIntoView({ block: "start", behavior });
  useEffect(() => toToday("instant"), []);
  const days = Array.from({ length: PAST_DAYS + FUTURE_DAYS + 1 }, (_, i) => addDays(today, i - PAST_DAYS));
  return (
    <div className="library">
      <Head icon="calendar" title="Calendar">
        <Segmented label="Show" value={filter} options={[{ id: "all", label: "All" }, { id: "tasks", label: "Tasks" }, { id: "notes", label: "Notes" }]} onChange={(calendarFilter) => setSettings({ calendarFilter })} />
        <label className="check-label"><input type="checkbox" checked={completed} onChange={(e) => setSettings({ calendarShowCompleted: e.currentTarget.checked })} /> Completed</label>
        <button type="button" className="button" onClick={() => toToday("smooth")}><Icon name="today" size={14} /> Today</button>
      </Head>
      <div className="lib-scroll narrow" ref={scroller}>{days.map((d) => <Day key={d} day={d} today={today} filter={filter} note={notes.get(d)} tasks={tasks.filter(({ task }) => task.due.slice(0, 10) === d)} />)}</div>
    </div>
  );
}

export function TagScreen({ tag }) {
  const lib = useStore((s) => s.library), index = useStore((s) => s.index), [picking, setPicking] = useState(false);
  const hits = tagged(index, tag, new Set(liveDocs(lib).map((m) => m.id)));
  const color = tagColor(tag, lib.settings);
  const groups = Map.groupBy(hits, (h) => h.doc);
  return (
    <div className="library">
      <Head icon="hash" title={tag}><button type="button" className="chip" style={{ background: color }} aria-label="Tag colour" title="Tag colour" onClick={() => setPicking(!picking)} /></Head>
      <div className="lib-scroll narrow">
        {picking && <Swatches custom label="Tag colours" colors={TAG_PALETTE} value={color} onPick={(c) => setSettings({ tagColors: { ...getState().library.settings.tagColors, [tag.toLowerCase()]: c } })} />}
        {[...groups].map(([doc, list]) => <section key={doc} className="day"><h2><button type="button" onClick={() => openDoc(doc)}>{titleOf(lib.docs[doc])}</button></h2>{list.map((h, i) => <button key={i} type="button" className="day-note" onClick={() => openDoc(doc, h.tag.block)}>{h.tag.text}</button>)}</section>)}
        {!hits.length && <div className="empty-state"><Icon name="hash" size={28} /><p>No document uses this tag now.</p></div>}
      </div>
    </div>
  );
}
