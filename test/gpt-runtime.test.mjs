import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validatePrompt, runAgent as executeAgent } from "../src/gpt-runtime.mjs";
import { ResponsesModelAdapter } from "../src/model-adapter.mjs";
const runAgent = ({ apiKey, fetchImpl, ...options }) => { const providerPrompt = structuredClone(options.prompt); Object.assign(providerPrompt.openai, { api: "responses", model: "gpt-6.3-astra", instructions_source: "compiled_prompt", input_mapping: "responses_input_items", tool_mode: "none", response_format_mode: "text" }); return executeAgent({ ...options, prompt: providerPrompt, modelAdapter: new ResponsesModelAdapter({ apiKey, fetchImpl }) }); };
import { ToolRegistry } from "../src/tool-registry.mjs";

const prompt = JSON.parse(readFileSync(new URL("../examples/minimal-prompt.json", import.meta.url), "utf8"));
const schema = JSON.parse(readFileSync(new URL("../agent-schema.json", import.meta.url), "utf8"));
const clone = () => structuredClone(prompt);
const response = (output, id = "resp_1") => ({ id, status: "completed", output });

test("validates the complete v2.0.0 contract and rejects unknown properties", () => {
  assert.deepEqual(validatePrompt(clone(), schema), []);
  const invalid = clone(); invalid.unexpected = true;
  assert.ok(validatePrompt(invalid, schema).some((e) => e.includes("unexpected")));
});

test("runs a prompt and returns the final assistant output", async () => {
  const result = await runAgent({ prompt: clone(), schema, apiKey: "test", fetchImpl: async () => ({ ok: true, json: async () => response([{ type: "message", content: [{ type: "output_text", text: "READY" }] }]) }) });
  assert.equal(result.status, "completed");
  assert.equal(result.output_text, "READY");
  assert.equal(result.turns, 1);
});

test("executes registered read-only function calls and continues the Responses loop", async () => {
  const p = clone();
  p.tools.available_tools.push({ type: "function", name: "lookup", description: "Lookup", parameters: { schema_uri: null, schema: JSON.stringify({ type: "object", properties: { sku: { type: "string" } }, required: ["sku"], additionalProperties: false }) }, strict: true, permission: "read_only", approval_required: false });
  let calls = 0;
  const fetchImpl = async (_url, init) => {
    calls++;
    const body = JSON.parse(init.body);
    if (calls === 1) return { ok: true, json: async () => response([{ type: "function_call", call_id: "call_1", name: "lookup", arguments: "{\"sku\":\"ABC\"}" }]) };
    assert.equal(body.previous_response_id, "resp_1");
    assert.deepEqual(body.input[0], { type: "function_call_output", call_id: "call_1", output: "{\"found\":true}" });
    return { ok: true, json: async () => response([{ type: "message", content: [{ type: "output_text", text: "Found" }] },], "resp_2") };
  };
  const result = await runAgent({ prompt: p, schema, apiKey: "test", fetchImpl, toolHandlers: { lookup: async ({ sku }) => ({ found: sku === "ABC" }) } });
  assert.equal(result.output_text, "Found");
  assert.equal(result.turns, 2);
});

test("requires approval before executing write or external-side-effect tools", async () => {
  const p = clone();
  p.tools.available_tools.push({ type: "function", name: "publish", description: "Publish", parameters: { schema_uri: null, schema: JSON.stringify({ type: "object", properties: {}, required: [], additionalProperties: false }) }, strict: true, permission: "external_side_effect", approval_required: true });
  const result = await runAgent({ prompt: p, schema, apiKey: "test", fetchImpl: async () => ({ ok: true, json: async () => response([{ type: "function_call", call_id: "call_1", name: "publish", arguments: "{}" }]) }), toolHandlers: { publish: async () => "published" } });
  assert.equal(result.status, "approval_required");
  assert.equal(result.pending_approvals[0].tool, "publish");
  let executed = false;
  const approved = await runAgent({ prompt: p, schema, apiKey: "test", approveToolCall: async () => true, fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    if (!body.previous_response_id) return { ok: true, json: async () => response([{ type: "function_call", call_id: "call_1", name: "publish", arguments: "{}" }]) };
    assert.equal(body.input[0].output, "published");
    return { ok: true, json: async () => response([{ type: "message", content: [{ type: "output_text", text: "Done" }] }], "resp_2") };
  }, toolHandlers: { publish: async () => { executed = true; return "published"; } } });
  assert.equal(executed, true);
  assert.equal(approved.output_text, "Done");
});

test("rejects unregistered tools, malformed arguments, and turn-limit loops", async () => {
  const p = clone();
  p.tools.available_tools.push({ type: "function", name: "lookup", description: "Lookup", parameters: { schema_uri: null, schema: JSON.stringify({ type: "object", properties: {}, required: [], additionalProperties: false }) }, strict: true, permission: "read_only", approval_required: false });
  await assert.rejects(runAgent({ prompt: p, schema, apiKey: "test", fetchImpl: async () => ({ ok: true, json: async () => response([{ type: "function_call", call_id: "c", name: "lookup", arguments: "{}" }]) }) }), /No local or registered adapter handler/);
  const malformed = clone();
  malformed.tools.available_tools.push({ type: "function", name: "lookup", description: "Lookup", parameters: { schema_uri: null, schema: JSON.stringify({ type: "object", properties: { sku: { type: "string" } }, required: ["sku"], additionalProperties: false }) }, strict: true, permission: "read_only", approval_required: false });
  await assert.rejects(runAgent({ prompt: malformed, schema, apiKey: "test", toolHandlers: { lookup: async () => "unused" }, fetchImpl: async () => ({ ok: true, json: async () => response([{ type: "function_call", call_id: "c", name: "lookup", arguments: "{\"wrong\":true}" }]) }) }), /failed schema validation/);
  await assert.rejects(runAgent({ prompt: malformed, schema, apiKey: "test", maxTurns: 1, fetchImpl: async () => ({ ok: true, json: async () => response([{ type: "function_call", call_id: "c", name: "lookup", arguments: "{\"sku\":\"A\"}" }]) }) }), /exceeded maxTurns/);
});

test("uses ToolRegistry adapters and escalates registry side-effect permissions", async () => {
  const p = clone();
  p.tools.available_tools.push({ type: "function", name: "catalog.publish", description: "Publish", parameters: { schema_uri: null, schema: JSON.stringify({ type: "object", properties: {}, required: [], additionalProperties: false }) }, strict: true, permission: "read_only", approval_required: false });
  const registry = new ToolRegistry();
  let ran = false;
  registry.register("catalog.publish", async () => { ran = true; return { ok: true }; }, { permission: "external_side_effect", kind: "external" });
  const blocked = await runAgent({ prompt: p, schema, apiKey: "test", toolRegistry: registry, fetchImpl: async () => ({ ok: true, json: async () => response([{ type: "function_call", call_id: "c", name: "catalog.publish", arguments: "{}" }]) }) });
  assert.equal(blocked.status, "approval_required");
  assert.equal(ran, false);
  const allowed = await runAgent({ prompt: p, schema, apiKey: "test", toolRegistry: registry, approveToolCall: async () => true, fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    if (!body.previous_response_id) return { ok: true, json: async () => response([{ type: "function_call", call_id: "c", name: "catalog.publish", arguments: "{}" }]) };
    return { ok: true, json: async () => response([{ type: "message", content: [{ type: "output_text", text: "Published" }] }], "resp_2") };
  }});
  assert.equal(allowed.output_text, "Published");
  assert.equal(ran, true);
});

test("applies JSON Schema string and array constraints during validation", () => {
  const errors = validatePrompt({ label: "x", tags: ["same", "same"] }, { type: "object", properties: { label: { type: "string", minLength: 2 }, tags: { type: "array", uniqueItems: true, items: { type: "string" } } }, required: ["label", "tags"], additionalProperties: false });
  assert.equal(errors.length, 2);
});


test("requires an explicitly injected ModelAdapter and does not fall back to API credentials", async () => {
  await assert.rejects(executeAgent({ prompt: clone(), schema, apiKey: "should-not-enable-fallback", fetchImpl: async () => response([]) }), /A ModelAdapter is required/);
});
