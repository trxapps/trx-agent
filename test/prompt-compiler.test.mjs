import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compilePrompt, sendResponsesRequest } from "../src/prompt-compiler.mjs";

const sample = JSON.parse(readFileSync(new URL("../examples/minimal-prompt.json", import.meta.url), "utf8"));
const prompt = () => { const value = structuredClone(sample); value.openai.model = "gpt-6.3-astra"; value.openai.api = "responses"; value.openai.instructions_source = "compiled_prompt"; value.openai.input_mapping = "responses_input_items"; value.openai.tool_mode = "none"; value.openai.response_format_mode = "text"; return value; };

test("compiles a contract-shaped v2.0.0 prompt into Responses API body", () => {
  const p = prompt();
  const result = compilePrompt(p);
  assert.equal(result.model, "gpt-6.3-astra");
  assert.match(result.instructions, /Task: Return the exact word READY/);
  assert.equal(result.input[0].content[0].text, "Reply with READY.");
  assert.equal(result.store, false);
  assert.equal(result.metadata.prompt_id, "trx-agent-smoke-test");
});

test("maps image assets to input_image", () => {
  const p = prompt();
  p.input.images.push({ id:"ref-image", uri:"https://example.com/a.png", mime_type:"image/png", description:"Reference", detail:"high", timestamp:null });
  assert.deepEqual(compilePrompt(p).input[0].content[1], { type:"input_image", image_url:"https://example.com/a.png", detail:"high" });
});

test("maps function calling and web search tools", () => {
  const p = prompt();
  p.tools.available_tools.push(
    { type:"function", name:"lookup", description:"Lookup", parameters:{ schema_uri:null, schema:{ type:"object", properties:{ sku:{ type:"string" } }, required:["sku"], additionalProperties:false } }, strict:true, permission:"read_only", approval_required:false },
    { type:"web_search", name:"web_search", description:"Search", parameters:{ schema_uri:null, schema:null }, strict:false, permission:"read_only", approval_required:false }
  );
  assert.deepEqual(compilePrompt(p).tools.map((tool) => tool.type), ["function","web_search"]);
});

test("maps strict Structured Outputs", () => {
  const p = prompt();
  p.openai.response_format_mode = "structured_outputs";
  p.output.openai_text_format = { type:"json_schema", name:"answer", strict:true, schema_uri:null };
  const schema = { type:"object", properties:{ answer:{ type:"string" } }, required:["answer"], additionalProperties:false };
  assert.deepEqual(compilePrompt(p, { outputSchema:schema }).text.format.schema, schema);
});

test("rejects missing model, unsupported modalities, and unsupported tools", () => {
  const noModel = prompt(); noModel.openai.model = null;
  assert.throws(() => compilePrompt(noModel), /model is required/);
  const audio = prompt(); audio.input.audio.push({ id:"audio", uri:"https://example.com/a.wav", mime_type:"audio/wav", description:null, detail:"unknown", timestamp:null });
  assert.throws(() => compilePrompt(audio), /Audio requires/);
  const mcp = prompt(); mcp.tools.available_tools.push({ type:"mcp", name:"remote", description:"Remote", parameters:{ schema_uri:null, schema:null }, strict:false, permission:"read_only", approval_required:false });
  assert.throws(() => compilePrompt(mcp), /requires a dedicated adapter/);
});

test("rejects invalid strict output schema", () => {
  const p = prompt();
  p.openai.response_format_mode = "structured_outputs";
  p.output.openai_text_format = { type:"json_schema", name:"answer", strict:true, schema_uri:null };
  assert.throws(() => compilePrompt(p, { outputSchema:{ type:"object", properties:{ answer:{ type:"string" } }, required:[], additionalProperties:false } }), /require every property/);
});

test("sends request to Responses endpoint and handles provider errors", async () => {
  let url;
  const okFetch = async (u) => { url=u; return { ok:true, json:async()=>({ id:"resp_test" }) }; };
  const result = await sendResponsesRequest({ input:"hello" }, { apiKey:"test", fetchImpl:okFetch });
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(result.id, "resp_test");
  const badFetch = async () => ({ ok:false, status:400, json:async()=>({ error:{ message:"Bad request" } }) });
  await assert.rejects(sendResponsesRequest({}, { apiKey:"test", fetchImpl:badFetch }), (error) => error.status===400 && /Bad request/.test(error.message));
});

test("all companion catalogs share contract version 2.0.0", () => {
  const read = (name) => JSON.parse(readFileSync(new URL("../" + name, import.meta.url), "utf8"));
  assert.equal(read("elements.json").version, "2.0.0");
  assert.equal(read("rules.json").version, "2.0.0");
  assert.deepEqual(read("workflows.json").workflows.map((w) => w.id), ["create_prompt","understand_prompt","audit_prompt","revise_prompt"]);
});
