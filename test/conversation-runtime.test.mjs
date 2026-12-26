import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runAgent as executeAgent } from "../src/gpt-runtime.mjs";
import { ResponsesModelAdapter } from "../src/model-adapter.mjs";
const runAgent = ({ apiKey, fetchImpl, ...options }) => { const providerPrompt = structuredClone(options.prompt); Object.assign(providerPrompt.openai, { api: "responses", model: "gpt-6.3-astra", instructions_source: "compiled_prompt", input_mapping: "responses_input_items", tool_mode: "none", response_format_mode: "text" }); return executeAgent({ ...options, prompt: providerPrompt, modelAdapter: new ResponsesModelAdapter({ apiKey, fetchImpl }) }); };
import { ConversationManager } from "../src/conversation-manager.mjs";

const prompt = JSON.parse(readFileSync(new URL("../examples/minimal-prompt.json", import.meta.url), "utf8"));
const schema = JSON.parse(readFileSync(new URL("../agent-schema.json", import.meta.url), "utf8"));

test("reuses session history on later turns without sharing sessions", async () => {
  const manager = new ConversationManager();
  manager.create({ id: "chat-a" });
  const requests = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    return { ok: true, json: async () => ({ id: "r" + requests.length, status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "answer-" + requests.length }] }] }) };
  };
  await runAgent({ prompt, schema, apiKey: "test", fetchImpl, conversationManager: manager, sessionId: "chat-a", userInput: "First message" });
  await runAgent({ prompt, schema, apiKey: "test", fetchImpl, conversationManager: manager, sessionId: "chat-a", userInput: "Follow up" });
  assert.equal(requests[1].input.length, 3);
  assert.equal(requests[1].input[2].content[0].text, "Follow up");
  assert.equal(manager.get("chat-a").messages.length, 4);
});

test("evaluates configured quality criteria and emits a controlled revision plan", async () => {
  const p = structuredClone(prompt);
  p.evaluation.quality_criteria.push({ criterion: "clarity", description: "Clear answer", weight: 1, required: true });
  const result = await runAgent({ prompt: p, schema, apiKey: "test", qualityEvaluator: async () => [{ criterion: "clarity", score: 40, weight: 1 }], fetchImpl: async () => ({ ok: true, json: async () => ({ id: "quality-1", status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "READY" }] }] }) }) });
  assert.equal(result.evaluation.passed, false);
  assert.equal(result.evaluation.quality.score, 40);
  assert.equal(result.revision_plan.automaticRevision, false);
  assert.equal(result.revision_plan.requiresHumanReview, true);
});


test("stores the first user input exactly once before the assistant response", async () => {
  const manager = new ConversationManager();
  manager.create({ id: "first-turn" });
  await executeAgent({ prompt, schema, modelAdapter: { execute: async () => ({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "Reply" }] }] }) }, conversationManager: manager, sessionId: "first-turn", userInput: "Hello" });
  const messages = manager.get("first-turn").messages;
  assert.deepEqual(messages.map(({ role, content }) => ({ role, content })), [
    { role: "user", content: "Hello" },
    { role: "assistant", content: "Reply" }
  ]);
});
