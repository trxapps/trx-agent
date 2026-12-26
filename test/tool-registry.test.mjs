import test from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tool-registry.mjs";

test("registers and executes named local or external adapter handlers", async () => {
  const registry = new ToolRegistry();
  registry.register("catalog.lookup", async ({ sku }) => ({ sku, source: "catalog-adapter" }), { permission: "read_only", kind: "external" });
  assert.deepEqual(await registry.execute("catalog.lookup", { sku: "ABC" }), { sku: "ABC", source: "catalog-adapter" });
  assert.equal(registry.get("catalog.lookup").kind, "external");
});

test("prevents duplicate names and unknown execution", async () => {
  const registry = new ToolRegistry();
  registry.register("local.ping", async () => "pong");
  assert.throws(() => registry.register("local.ping", async () => "again"), /already registered/);
  await assert.rejects(registry.execute("missing", {}), /not registered/);
});

test("enforces registry permission metadata", () => {
  const registry = new ToolRegistry();
  assert.throws(() => registry.register("bad", async () => null, { permission: "admin" }), /permission/);
});
