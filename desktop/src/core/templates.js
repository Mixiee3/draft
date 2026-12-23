// Built-in templates (Import.swift). A user's own templates are documents whose metadata has `template`: a category name.
import { reId } from "./blocks.js";
import { markdownToBlocks } from "./mdparse.js";

export const BUILT_IN_TEMPLATES = [
  { id: "tpl_meeting", title: "Meeting notes", category: "Work", markdown: "## Attendees\n- \n\n## Agenda\n1. \n\n## Decisions\n- \n\n## Actions\n- [ ] " },
  { id: "tpl_brief", title: "Project brief", category: "Work", markdown: "## Why\n\n## Outcome we want\n\n## Scope\n- In:\n- Out:\n\n## Milestones\n| Milestone | Date | Owner |\n| --- | --- | --- |\n|  |  |  |\n\n## Risks\n- " },
  { id: "tpl_weekly", title: "Weekly review", category: "Personal", markdown: "## What went well\n- \n\n## What was hard\n- \n\n## Next week\n- [ ] \n\n## One thing to let go of\n" },
  { id: "tpl_reading", title: "Reading notes", category: "Learning", markdown: "**Author:** \n**Finished:** \n\n## Big ideas\n- \n\n## Quotes\n> \n\n## What I'll try\n- [ ] " },
  { id: "tpl_daily", title: "Daily plan", category: "Personal", markdown: "## Top three\n- [ ] \n- [ ] \n- [ ] \n\n## Notes\n\n## Grateful for\n- " },
];
export const builtInTemplate = (id) => BUILT_IN_TEMPLATES.find((t) => t.id === id) ?? null;
export const templateBlocks = (template) => reId({ type: "doc", content: markdownToBlocks(template.markdown) }).content;
export const ownTemplates = (lib) => Object.values(lib.docs).filter((m) => m.template != null && m.deletedAt == null);
