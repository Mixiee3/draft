// Test documents. `bigDoc` and `showcaseDoc` are ports of the macOS app's own perf and showcase
// generators (Sources/Draft/Automation.swift: bigDoc(_:), showcaseDoc()), so Linux numbers are
// measured on the same block mix as perf-history/LATEST.md.

const t = (text, marks) => (marks ? { type: "text", text, marks } : { type: "text", text });
const p = (text, marks, attrs) => {
  const n = { type: "paragraph", content: [t(text, marks)] };
  if (attrs) n.attrs = attrs;
  return n;
};

/** Same as Draft's ensureBlockIds, but deterministic ids so runs are comparable. */
export function withIds(root, prefix = "b_") {
  const blockTypes = new Set([
    "paragraph", "heading", "blockquote", "codeBlock", "horizontalRule", "bulletList", "orderedList",
    "listItem", "taskList", "taskItem", "toggleList", "toggleItem", "callout", "pageBreak", "image", "file",
    "pageCard", "linkPreview", "table", "tableRow", "tableCell", "collection",
  ]);
  let counter = 0;
  const seen = new Set();
  const visit = (n) => {
    const out = { ...n };
    if (blockTypes.has(n.type)) {
      const id = n.attrs?.id;
      if (id && !seen.has(id)) seen.add(id);
      else {
        const fresh = `${prefix}${(counter++).toString(16).padStart(8, "0")}`;
        out.attrs = { ...(n.attrs ?? {}), id: fresh };
        seen.add(fresh);
      }
    }
    if (n.content) out.content = n.content.map(visit);
    return out;
  };
  return visit(root);
}

/** Port of `Automation.bigDoc(_:)`: n top-level blocks in a fixed 10-way mix. */
export function bigDoc(n) {
  const blocks = [];
  let i = 0;
  while (blocks.length < n) {
    switch (i % 10) {
      case 0: blocks.push({ type: "heading", attrs: { level: 2 }, content: [t(`Section ${Math.floor(i / 10)}`)] }); break;
      case 1: case 2: case 3:
        blocks.push(p(`Paragraph ${i}: a sentence of ordinary length to make lines wrap like real notes do in a long document.`)); break;
      case 4: blocks.push({ type: "bulletList", content: [0, 1, 2].map((k) => ({ type: "listItem", content: [p(`Bullet ${i}.${k} with some text`)] })) }); break;
      case 5: blocks.push({ type: "taskList", content: [{ type: "taskItem", attrs: { checked: i % 20 === 5 }, content: [p(`Task ${i}`)] }] }); break;
      case 6: blocks.push(p("Bold and highlighted ", [{ type: "bold" }])); break;
      case 7: blocks.push({ type: "orderedList", attrs: { start: 1 }, content: [0, 1].map((k) => ({ type: "listItem", content: [p(`Step ${k}`)] })) }); break;
      case 8:
        blocks.push({ type: "toggleList", content: [{ type: "toggleItem", attrs: { open: i % 40 !== 8 },
          content: [p(`Toggle ${i}`), { type: "bulletList", content: [{ type: "listItem", content: [p("inside")] }] }] }] });
        break;
      default: blocks.push({ type: "blockquote", content: [p(`A quote ${i}`)] });
    }
    i += 1;
  }
  return withIds({ type: "doc", content: blocks });
}

/** Port of `Automation.showcaseDoc()`. */
export function showcaseDoc() {
  return withIds({ type: "doc", content: [
    p("Block types in Draft v0.2.1."),
    { type: "callout", attrs: { icon: "💡" }, content: [p("Callouts hold a tip or a warning."), p("They can span several paragraphs.")] },
    { type: "toggleList", content: [
      { type: "toggleItem", attrs: { open: true }, content: [p("An open toggle"), { type: "bulletList", content: [{ type: "listItem", content: [p("Its child is visible")] }] }] },
      { type: "toggleItem", attrs: { open: false }, content: [p("A collapsed toggle"), { type: "bulletList", content: [{ type: "listItem", content: [p("Hidden child")] }] }] },
    ] },
    { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [p("Typed with “x ”")] }] },
    p("Regular separator"), { type: "horizontalRule" },
    p("Strong"), { type: "horizontalRule", attrs: { variant: "strong" } },
    p("Dotted"), { type: "horizontalRule", attrs: { variant: "dotted" } },
    p("Three dots"), { type: "horizontalRule", attrs: { variant: "dots" } },
    p("Next comes a page break"), { type: "pageBreak" },
    p("End."),
  ] });
}

/**
 * Every node type and mark in docs/FORMAT.md, plus the cases that are easy to lose:
 * unknown attributes, an unknown node type (block and inline), an unknown mark, explicit nulls,
 * empty `attrs: {}` and `content: []`, and marks on a non-text inline node.
 */
export function kitchenSink() {
  return withIds({ type: "doc", content: [
    { type: "heading", attrs: { level: 1, font: "serif", futureAttr: { nested: [1, 2, 3] } }, content: [t("Kitchen sink")] },
    { type: "heading", attrs: { level: 2 }, content: [t("Subtitle")] },
    { type: "heading", attrs: { level: 3 }, content: [t("Heading")] },
    { type: "heading", attrs: { level: 4 }, content: [t("Strong")] },
    p("Caption text", null, { variant: "caption", textAlign: "center" }),
    p("Glass paragraph", null, { decoration: "glass", blockColor: "#cfdcfb", font: "rounded" }),
    { type: "paragraph", attrs: { decoration: null, mystery: "keep me" }, content: [
      t("plain "), t("bold", [{ type: "bold" }]), t(" "), t("italic", [{ type: "italic" }]), t(" "),
      t("under", [{ type: "underline" }]), t(" "), t("strike", [{ type: "strike" }]), t(" "), t("code", [{ type: "code" }]), t(" "),
      t("highlight", [{ type: "highlight", attrs: { color: "#fff3a3" } }]), t(" "),
      t("colour", [{ type: "textStyle", attrs: { color: "#5b6cf0" } }]), t(" "),
      t("gradient", [{ type: "effect", attrs: { kind: "gradient", stops: "#5c6bf0,#f08c73", at: "0,100", angle: 90, focusX: 0.2, focusY: 0.8, intensity: 0.7 } }]), t(" "),
      t("spectrum", [{ type: "effect", attrs: { kind: "spectrum", palette: "aurora", speed: "slow", direction: "forward" } }]), t(" "),
      t("link", [{ type: "link", attrs: { href: "https://example.org", target: "_blank" } }]), t(" "),
      t("doc link", [{ type: "docLink", attrs: { docId: "d_other", blockId: "b_x" } }]), t(" "),
      t("2027-02-01", [{ type: "date", attrs: { date: "2027-02-01" } }]), t(" "),
      t("bold+italic+future", [{ type: "bold" }, { type: "italic" }, { type: "sparkle", attrs: { level: 3 } }]),
      { type: "hardBreak", marks: [{ type: "bold" }] },
      t("after break"),
      { type: "hardBreak", attrs: {} },
      t("empty mark attrs", [{ type: "italic", attrs: {} }]),
      { type: "mention", attrs: { userId: "u_1" } },
    ] },
    { type: "paragraph", attrs: {}, content: [] },
    { type: "blockquote", content: [p("A quote")] },
    { type: "codeBlock", attrs: { language: "swift" }, content: [t("let x = 1\nprint(x)")] },
    { type: "bulletList", content: [{ type: "listItem", attrs: { blockColor: "#e3f7a8" }, content: [p("Bullet"),
      { type: "bulletList", content: [{ type: "listItem", content: [p("Nested bullet")] }] }] }] },
    { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [p("Third")] }, { type: "listItem", content: [p("Fourth")] }] },
    { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true, due: "2027-02-03" }, content: [p("Done task")] },
      { type: "taskItem", attrs: { checked: false }, content: [p("Open task")] }] },
    { type: "toggleList", content: [{ type: "toggleItem", attrs: { open: false }, content: [p("Collapsed"), p("Hidden but kept")] }] },
    { type: "callout", attrs: { icon: "⚠️" }, content: [p("Careful", null, { blockColor: "#ffd9c7" })] },
    { type: "horizontalRule", attrs: { variant: "dots" } },
    { type: "pageBreak" },
    { type: "image", attrs: { assetId: "0123456789abcdef0123456789abcdef.png", alt: "Gradient", caption: "A caption", width: 0.5 } },
    { type: "file", attrs: { assetId: "fedcba9876543210fedcba9876543210.pdf", name: "Plan.pdf", size: 48213 } },
    { type: "pageCard", attrs: { docId: "d_child", title: "Meeting", presentation: "card", size: "medium", preview: "gallery" } },
    { type: "linkPreview", attrs: { url: "https://example.org", title: "Example", summary: "An example", site: "example.org" } },
    { type: "table", content: [
      { type: "tableRow", content: [{ type: "tableCell", content: [t("Name", [{ type: "bold" }])] }, { type: "tableCell", content: [t("Value")] }] },
      { type: "tableRow", content: [{ type: "tableCell", content: [t("a")] }, { type: "tableCell", attrs: { align: "right" }, content: [] }] },
    ] },
    { type: "collection", attrs: { data: { fields: [{ id: "f1", name: "Status", kind: "select" }], items: [{ id: "i1", values: { f1: "Done" } }], views: [{ kind: "table" }] } } },
    { type: "timeline", attrs: { id: "b_future", range: "2027" }, content: [p("A node type from a future version")] },
    p("End."),
  ] });
}
