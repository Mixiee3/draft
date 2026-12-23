#!/usr/bin/env node
// MCP server for agents such as Claude Code: reads the vault and queues proposals the user reviews in Draft.
//   draft-mcp.mjs --vault <folder>      JSON-RPC, one message a line, on stdin and stdout
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { AgentError, allowed, isDestructive, permissionOf } from "../src/core/agents/edits.js";
import { AgentStore } from "../src/core/agents/store.js";
import { TOOLS } from "./mcp/list.js";
import { PROPOSE } from "./mcp/propose.js";
import { READ } from "./mcp/read.js";

const PROTOCOL = "2025-03-26", NO_METHOD = -32601, NAME_LENGTH = 64;
const { values: { vault } } = parseArgs({ options: { vault: { type: "string" } } });
if (!vault || !path.isAbsolute(vault)) { console.error("Usage: draft-mcp.mjs --vault <full path of Draft's vault>"); process.exit(2); }
const store = new AgentStore(vault);
let client = "unknown"; // permissions in Draft's settings are per name

/* ---------- Arguments ---------- */

const KINDS = { string: (v) => typeof v === "string", integer: Number.isInteger, array: Array.isArray, object: (v) => v !== null && typeof v === "object" && !Array.isArray(v) };
function check(value, schema, name) {
  if (!KINDS[schema.type](value)) throw new AgentError(`${name} must be ${schema.type === "string" ? "text" : `an ${schema.type}`}.`);
  if (schema.enum && !schema.enum.includes(value)) throw new AgentError(`${name} must be one of: ${schema.enum.join(", ")}.`);
  if (schema.type === "integer" && value < schema.minimum) throw new AgentError(`${name} must be at least ${schema.minimum}.`);
  if (schema.type === "array") {
    if (value.length < schema.minItems || value.length > schema.maxItems) throw new AgentError(`${name} needs ${schema.minItems}–${schema.maxItems} entries.`);
    value.forEach((v, i) => check(v, schema.items, `${name}[${i}]`));
  }
  if (schema.type !== "object") return;
  const lost = schema.required.find((k) => value[k] === undefined), extra = Object.keys(value).find((k) => !Object.hasOwn(schema.properties, k));
  if (lost) throw new AgentError(`${lost} is required${name === "arguments" ? "" : ` in ${name}`}.`);
  if (extra) throw new AgentError(`${extra} is not a field of ${name}.`);
  for (const [k, v] of Object.entries(value)) check(v, schema.properties[k], k);
}

/* ---------- Calls ---------- */

const denied = (what) => { throw new AgentError(`Draft doesn't allow ${client} to ${what}. The user can change this in Draft › Settings › Agents.`); };

async function propose(at, permission, name, args) {
  const proposal = { ...(await PROPOSE[name](at, args)), client };
  if (isDestructive(proposal) && !allowed(permission, "destructive")) denied("propose destructive changes (deleting content, replacing a whole note or moving notes)");
  await store.save(proposal);
  return { request_id: proposal.id, status: proposal.status, message: "Review this proposal in Draft. Nothing was changed yet." };
}

async function call(name, args) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new AgentError(`Unknown Draft tool: ${name}`);
  check(args, tool.inputSchema, "arguments");
  const at = { store, lib: await store.library() }, permission = permissionOf(at.lib.settings, client), proposes = Object.hasOwn(PROPOSE, name);
  if (!allowed(permission, proposes ? "propose" : "read")) denied(proposes ? "propose changes" : "read notes");
  await store.record({ time: Date.now(), client, tool: name, ...(args.document_id ? { document: args.document_id } : {}) });
  const result = proposes ? await propose(at, permission, name, args) : await READ[name](at, args);
  return typeof result === "string" ? result : JSON.stringify(result, null, 2);
}

/* ---------- Protocol ---------- */

const text = (body, isError) => ({ result: { content: [{ type: "text", text: body }], isError } });
const METHODS = {
  initialize: ({ clientInfo, protocolVersion }) => {
    if (typeof clientInfo?.name === "string" && clientInfo.name) client = clientInfo.name.slice(0, NAME_LENGTH);
    return { result: { protocolVersion: typeof protocolVersion === "string" ? protocolVersion : PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "draft-mcp", version: "0.2.0" } } };
  },
  ping: () => ({ result: {} }),
  "tools/list": () => ({ result: { tools: TOOLS } }),
  "tools/call": async ({ name, arguments: args }) => {
    try { return text(await call(name, args ?? {}), false); } catch (e) {
      if (!(e instanceof AgentError)) console.error(e);
      return text(e.message, true);
    }
  },
};

for await (const line of createInterface({ input: process.stdin })) {
  let message = null;
  try { message = JSON.parse(line); } catch { continue; } // not a message
  if (message?.id == null || typeof message.method !== "string") continue; // notifications need no answer
  const answer = Object.hasOwn(METHODS, message.method) ? await METHODS[message.method](message.params ?? {}) : { error: { code: NO_METHOD, message: "Method not found" } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, ...answer })}\n`);
}
