import test from "node:test";
import assert from "node:assert/strict";
import { ConversationManager } from "../src/conversation-manager.mjs";

test("creates isolated sessions and appends ordered conversation turns", () => {
  const manager = new ConversationManager();
  const session = manager.create({ id: "s1", context: { customer: "A" } });
  manager.append("s1", { role: "user", content: "Hello" });
  manager.append("s1", { role: "assistant", content: "Hi" });
  assert.equal(session.id, "s1");
  assert.deepEqual(manager.get("s1").messages.map((m) => m.role), ["user", "assistant"]);
  assert.deepEqual(manager.get("s1").context, { customer: "A" });
});

test("enforces bounded history and supports deletion", () => {
  const manager = new ConversationManager({ maxMessages: 2 });
  manager.create({ id: "s2" });
  manager.append("s2", { role: "user", content: "one" });
  manager.append("s2", { role: "assistant", content: "two" });
  manager.append("s2", { role: "user", content: "three" });
  assert.deepEqual(manager.get("s2").messages.map((m) => m.content), ["two", "three"]);
  assert.equal(manager.delete("s2"), true);
  assert.equal(manager.get("s2"), null);
});

test("rejects invalid roles and unknown sessions", () => {
  const manager = new ConversationManager();
  assert.throws(() => manager.append("missing", { role: "user", content: "x" }), /not found/);
  manager.create({ id: "s3" });
  assert.throws(() => manager.append("s3", { role: "system", content: "x" }), /role/);
});
