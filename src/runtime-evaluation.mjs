const words = (value) => String(value ?? "").trim().split(/\\s+/).filter(Boolean);

export function evaluateRuntimeResult({ output, control = {}, evaluation = {} } = {}) {
  const text = String(output ?? "");
  const constraints = control.constraints || {};
  const findings = [];
  for (const required of constraints.must_include || []) {
    if (!text.includes(required)) findings.push({ severity: "high", category: "required_content", finding: "Required content is missing: " + required });
  }
  for (const forbidden of constraints.must_exclude || []) {
    if (text.includes(forbidden)) findings.push({ severity: "high", category: "forbidden_content", finding: "Forbidden content is present: " + forbidden });
  }
  const count = words(text).length;
  const limits = constraints.length_limits || {};
  if (Number.isFinite(limits.min_words) && count < limits.min_words) findings.push({ severity: "medium", category: "length", finding: "Output has " + count + " words; minimum is " + limits.min_words });
  if (Number.isFinite(limits.max_words) && limits.max_words > 0 && count > limits.max_words) findings.push({ severity: "medium", category: "length", finding: "Output has " + count + " words; maximum is " + limits.max_words });
  for (const rule of evaluation.validation_rules || []) {
    if (rule.startsWith("must_include:")) {
      const value = rule.slice("must_include:".length).trim();
      if (value && !text.includes(value)) findings.push({ severity: "high", category: "validation_rule", finding: "Validation rule failed: " + rule });
    }
  }
  const passed = findings.length === 0;
  return { passed, score: passed ? 100 : Math.max(0, Math.round(100 - findings.reduce((sum, item) => sum + (item.severity === "high" ? 30 : item.severity === "medium" ? 15 : 5), 0))), findings, word_count: count, evaluated_at: new Date().toISOString() };
}

export function createRevisionPlan(prompt, evaluationResult) {
  const revision = prompt?.revision || {};
  return {
    enabled: revision.enabled === true,
    preserve: [...(revision.preserve || [])],
    allowed_changes: [...(revision.allowed_changes || [])],
    prohibited_changes: [...(revision.prohibited_changes || [])],
    findings: (evaluationResult?.findings || []).map((item) => ({ ...item })),
    stop_conditions: [...(revision.stop_conditions || [])],
    requiresHumanReview: true,
    automaticRevision: false
  };
}
