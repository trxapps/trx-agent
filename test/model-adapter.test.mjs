import test from "node:test";
import assert from "node:assert/strict";
import { NativeModelAdapter, ModelAdapter } from "../src/model-adapter.mjs";
import { runAgent } from "../src/gpt-runtime.mjs";
import { readFileSync } from "node:fs";
const prompt = JSON.parse(readFileSync(new URL("../examples/minimal-prompt.json", import.meta.url), "utf8"));
const schema = JSON.parse(readFileSync(new URL("../agent-schema.json", import.meta.url), "utf8"));

test("native adapter delegates model execution to the host without API credentials", async () => {
  const adapter = new NativeModelAdapter(async (request) => {
    assert.equal(request.prompt.schema, "trx-agent-prompt");
    return { status: "completed", output_text: "READY", tool_calls: [] };
  });
  const result = await adapter.execute({ prompt: { schema: "trx-agent-prompt" }, input: [] });
  assert.equal(result.status, "completed");
  assert.equal(result.output_text, "READY");
  assert.deepEqual(result.output, [{ type: "message", content: [{ type: "output_text", text: "READY" }] }]);
});

test("native adapter normalizes host tool calls for runtime orchestration", async () => {
  const adapter = new NativeModelAdapter(async () => ({
    status: "completed",
    output_text: "",
    tool_calls: [{ id: "call-1", name: "lookup", arguments: { sku: "A1" } }]
  }));
  const result = await adapter.execute({ prompt: {} });
  assert.deepEqual(result.output[0], {
    type: "function_call", call_id: "call-1", name: "lookup", arguments: "{\"sku\":\"A1\"}"
  });
});

test("native adapter requires a host executor and rejects malformed host responses", async () => {
  assert.throws(() => new NativeModelAdapter(), /host executor/);
  const adapter = new NativeModelAdapter(async () => ({ output_text: 42 }));
  await assert.rejects(adapter.execute({ prompt: {} }), /output_text/);
});

test("ModelAdapter defines the adapter execution boundary", async () => {
  await assert.rejects(new ModelAdapter().execute({}), /must implement execute/);
});

test("host integration runs GPT Runtime with no API key or model identifier", async () => {
  const nativePrompt = structuredClone(prompt);
  nativePrompt.openai.model = null;
  nativePrompt.openai.api = "not_selected";
  const adapter = new NativeModelAdapter(async ({ prompt: received }) => {
    assert.equal(received.openai.model, null);
    return { status: "completed", output_text: "READY" };
  });
  const result = await runAgent({ prompt: nativePrompt, schema, modelAdapter: adapter });
  assert.equal(result.status, "completed");
  assert.equal(result.output_text, "READY");
});
