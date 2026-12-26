import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runAgent } from "../src/gpt-runtime.mjs";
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
  await runAgent({ prompt, schema, apiKey: "test", fetchImpl, conversationManager: manager, sessionId: "chat-a" });
  await runAgent({ prompt, schema, apiKey: "test", fetchImpl, conversationManager: manager, sessionId: "chat-a", userInput: "Follow up" });
  assert.equal(requests[1].input.length, 3);
  assert.equal(requests[1].input[2].content[0].text, "Follow up");
  assert.equal(manager.get("chat-a").messages.length, 4);
});
