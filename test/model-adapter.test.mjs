import test from "node:test";
import assert from "node:assert/strict";
import { NativeModelAdapter, ModelAdapter } from "../src/model-adapter.mjs";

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
