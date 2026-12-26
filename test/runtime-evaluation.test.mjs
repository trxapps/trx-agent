import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRuntimeResult, createRevisionPlan } from "../src/runtime-evaluation.mjs";

test("audits required and forbidden output constraints deterministically", () => {
  const result = evaluateRuntimeResult({ output: "READY", control: { constraints: { must_include: ["READY"], must_exclude: ["ERROR"], length_limits: { min_words: 1, max_words: 2 } } }, evaluation: { quality_criteria: [], validation_rules: [] } });
  assert.equal(result.passed, true);
  assert.equal(result.score, 100);
  const failed = evaluateRuntimeResult({ output: "READY ERROR extra words", control: { constraints: { must_include: ["READY"], must_exclude: ["ERROR"], length_limits: { min_words: 1, max_words: 2 } } }, evaluation: { quality_criteria: [], validation_rules: [] } });
  assert.equal(failed.passed, false);
  assert.ok(failed.findings.length >= 2);
});

test("creates a revision plan without silently changing prompt or output", () => {
  const prompt = { revision: { enabled: true, preserve: ["identity"], allowed_changes: ["tone"], prohibited_changes: ["identity"], stop_conditions: ["approved"] } };
  const evaluation = { passed: false, findings: [{ severity: "high", finding: "Wrong tone" }] };
  const plan = createRevisionPlan(prompt, evaluation);
  assert.deepEqual(plan.preserve, ["identity"]);
  assert.deepEqual(plan.allowed_changes, ["tone"]);
  assert.deepEqual(plan.prohibited_changes, ["identity"]);
  assert.equal(plan.requiresHumanReview, true);
});
