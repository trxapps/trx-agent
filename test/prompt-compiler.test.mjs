import test from "node:test";
import assert from "node:assert/strict";
import { compilePrompt, sendResponsesRequest } from "../src/prompt-compiler.mjs";

function prompt(overrides = {}) {
  return {
    schema: "trx-agent-prompt", version: "2.0.0",
    metadata: { id: "test-prompt" },
    instructions: { role: "Test agent", persona: null, responsibility: [], task: "Reply with OK.", objectives: [], priorities: [], behavior: [], decision_rules: [], execution_rules: [], completion_criteria: [] },
    context: {}, input: { text: ["Say OK."], images: [], audio: [], video: [], files: [], structured_data: { payload: null }, variables: { values: [] } },
    content: {}, visual_direction: {}, execution: {}, control: {}, tools: { available_tools: [] },
    output: { openai_text_format: { type: "text", name: null, strict: false } },
    revision: { enabled: false },
    openai: { api: "responses", model: "gpt-6.3-astra", store: false, reasoning_effort: "not_set", response_format_mode: "text", metadata: {} },
    ...overrides
  };
}

test("compiles v2.0.0 prompt into Responses API body", () => {
  const result = compilePrompt(prompt());
  assert.equal(result.model, "gpt-6.3-astra");
  assert.match(result.instructions, /Task: Reply with OK/);
  assert.equal(result.input[0].content[0].text, "Say OK.");
  assert.equal(result.store, false);
  assert.equal(result.metadata.prompt_id, "test-prompt");
});

test("maps image assets to input_image", () => {
  const p = prompt({ input: { ...prompt().input, images: [{ uri: "https://example.com/a.png", detail: "high" }] } });
  assert.deepEqual(compilePrompt(p).input[0].content[1], { type: "input_image", image_url: "https://example.com/a.png", detail: "high" });
});

test("maps function calling and web search tools", () => {
  const fn = { type: "function", name: "lookup", description: "Lookup", parameters: { schema: { type: "object", properties: { sku: { type: "string" } }, required: ["sku"], additionalProperties: false } }, strict: true };
  const web = { type: "web_search", name: "web_search", description: "Search", parameters: { schema: null }, strict: false };
  const p = prompt({ tools: { available_tools: [fn, web] } });
  assert.deepEqual(compilePrompt(p).tools.map((tool) => tool.type), ["function", "web_search"]);
});

test("maps strict Structured Outputs", () => {
  const p = prompt({ openai: { ...prompt().openai, response_format_mode: "structured_outputs" }, output: { openai_text_format: { type: "json_schema", name: "answer", strict: true } } });
  const schema = { type: "object", properties: { answer: { type: "string" } }, required: ["answer"], additionalProperties: false };
  assert.deepEqual(compilePrompt(p, { outputSchema: schema }).text.format.schema, schema);
});

test("rejects missing model, unsupported modalities, and unsupported tools", () => {
  assert.throws(() => compilePrompt(prompt({ openai: { ...prompt().openai, model: null } })), /model is required/);
  assert.throws(() => compilePrompt(prompt({ input: { ...prompt().input, audio: [{ uri: "https://example.com/a.wav" }] } })), /Audio requires/);
  assert.throws(() => compilePrompt(prompt({ tools: { available_tools: [{ type: "mcp" }] } })), /requires a dedicated adapter/);
});

test("rejects invalid strict output schema", () => {
  const p = prompt({ openai: { ...prompt().openai, response_format_mode: "structured_outputs" }, output: { openai_text_format: { type: "json_schema", name: "answer", strict: true } } });
  assert.throws(() => compilePrompt(p, { outputSchema: { type: "object", properties: { answer: { type: "string" } }, required: [], additionalProperties: false } }), /require every property/);
});

test("sends request to Responses endpoint and handles provider errors", async () => {
  let url;
  const okFetch = async (u) => { url = u; return { ok: true, json: async () => ({ id: "resp_test" }) }; };
  const result = await sendResponsesRequest({ input: "hello" }, { apiKey: "test", fetchImpl: okFetch });
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(result.id, "resp_test");
  const badFetch = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "Bad request" } }) });
  await assert.rejects(sendResponsesRequest({}, { apiKey: "test", fetchImpl: badFetch }), (error) => error.status === 400 && /Bad request/.test(error.message));
});
