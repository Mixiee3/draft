#!/usr/bin/env node
// Stands in for llama-server: same address, key, health check and stream; the answer depends on the question.
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const answers = (messages) => {
  const last = messages.at(-1).content, all = messages.map((m) => m.content).join("\n");
  if (/short notes on what this part/.test(last)) return "<think>hm</think>Part noted.";
  if (/reads clearly/.test(last)) return "<think>Let me tidy.</think>Pack the **red** bags\n\n- Tickets";
  if (/slowly/.test(last)) return Array.from({ length: 400 }, (_, i) => `word${i} `).join("");
  return `<think>Looking.</think>The dentist is on Friday [1]. ${all.includes("Part 2: Part noted.") ? "Combined." : ""}`;
};
createServer(async (req, res) => {
  if (req.url === "/health") { res.end("{}"); return; }
  if (req.headers.authorization !== `Bearer ${process.env.LLAMA_API_KEY}`) { res.writeHead(401).end("{}"); return; }
  let body = "";
  for await (const c of req) body += c;
  if (process.env.DRAFT_ENGINE_LOG) appendFileSync(process.env.DRAFT_ENGINE_LOG, `${body}\n`);
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const piece of answers(JSON.parse(body).messages).match(/[^]{1,7}/g)) {
    if (res.destroyed) return;
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
    await new Promise((r) => setTimeout(r, 4));
  }
  res.end("data: [DONE]\n\n");
}).listen(Number(arg("--port")), arg("--host"));
