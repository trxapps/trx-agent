import { ResponsesModelAdapter } from "./model-adapter.mjs";
import { evaluateRuntimeResult, createRevisionPlan } from "./runtime-evaluation.mjs";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

export function validatePrompt(value, schema) {
  const errors = [];
  function visit(data, rule, path) {
    if (!rule || typeof rule !== "object") { errors.push(path + ": invalid schema node"); return; }
    const types = Array.isArray(rule.type) ? rule.type : [rule.type];
    const validType = types.some((type) => type === "null" ? data === null : type === "array" ? Array.isArray(data) : type === "object" ? isObject(data) : type === "integer" ? Number.isInteger(data) : type === "number" ? typeof data === "number" && Number.isFinite(data) : type === "string" ? typeof data === "string" : type === "boolean" ? typeof data === "boolean" : true);
    if (!validType) { errors.push(path + ": expected " + types.join("|")); return; }
    if (rule.enum && !rule.enum.some((item) => JSON.stringify(item) === JSON.stringify(data))) errors.push(path + ": value is not in enum");
    if (own(rule, "const") && data !== rule.const) errors.push(path + ": value does not match const");
    if (typeof data === "string") {
      if (Number.isInteger(rule.minLength) && data.length < rule.minLength) errors.push(path + ": shorter than minLength");
      if (Number.isInteger(rule.maxLength) && data.length > rule.maxLength) errors.push(path + ": longer than maxLength");
      if (rule.pattern && !(new RegExp(rule.pattern).test(data))) errors.push(path + ": does not match pattern");
    }
    if (typeof data === "number") {
      if (Number.isFinite(rule.minimum) && data < rule.minimum) errors.push(path + ": below minimum");
      if (Number.isFinite(rule.maximum) && data > rule.maximum) errors.push(path + ": above maximum");
    }
    if (isObject(data) && rule.type === "object") {
      for (const key of rule.required || []) if (!own(data, key)) errors.push(path + "." + key + ": required property missing");
      if (Number.isInteger(rule.minProperties) && Object.keys(data).length < rule.minProperties) errors.push(path + ": fewer than minProperties");
      if (Number.isInteger(rule.maxProperties) && Object.keys(data).length > rule.maxProperties) errors.push(path + ": more than maxProperties");
      for (const [key, child] of Object.entries(data)) {
        if (!own(rule.properties || {}, key)) {
          if (rule.additionalProperties === false) errors.push(path + "." + key + ": unexpected property");
          else if (isObject(rule.additionalProperties)) visit(child, rule.additionalProperties, path + "." + key);
        } else visit(child, rule.properties[key], path + "." + key);
      }
    }
    if (Array.isArray(data) && rule.type === "array") {
      if (Number.isInteger(rule.minItems) && data.length < rule.minItems) errors.push(path + ": fewer than minItems");
      if (Number.isInteger(rule.maxItems) && data.length > rule.maxItems) errors.push(path + ": more than maxItems");
      if (rule.uniqueItems && new Set(data.map((item) => JSON.stringify(item))).size !== data.length) errors.push(path + ": items are not unique");
      if (rule.items) data.forEach((item, index) => visit(item, rule.items, path + "[" + index + "]"));
    }
  }
  visit(value, schema, "$");
  return errors;
}

function extractOutputText(response) {
  return (response.output || []).flatMap((item) => item.content || [])
    .filter((item) => item.type === "output_text" || item.type === "text")
    .map((item) => item.text || "").join("");
}

function toolDeclarations(prompt) {
  return new Map(prompt.tools.available_tools.filter((tool) => tool.type === "function").map((tool) => [tool.name, tool]));
}

function permissionRank(permission) {
  return ({ read_only: 0, write: 1, external_side_effect: 2 })[permission] ?? -1;
}

function requiresApproval(tool, prompt, registryTool) {
  const permission = permissionRank(registryTool?.permission) > permissionRank(tool.permission) ? registryTool.permission : tool.permission;
  return { required: tool.approval_required || (permission !== "read_only" && prompt.tools.permissions.require_approval_for_side_effects), permission };
}

function messageContent(text) {
  return [{ type: "input_text", text: String(text) }];
}

export async function runAgent({
  prompt, schema, modelAdapter, apiKey, fetchImpl, toolHandlers = {}, toolRegistry, approveToolCall,
  outputSchema, maxTurns = 8, signal, conversationManager, sessionId, userInput,
  evaluate = true, qualityEvaluator
} = {}) {
  if (!schema) throw new Error("agent-schema.json v2.0.0 is required.");
  const validationErrors = validatePrompt(prompt, schema);
  if (validationErrors.length) {
    const error = new Error("Prompt contract validation failed: " + validationErrors.slice(0, 8).join("; "));
    error.validationErrors = validationErrors;
    throw error;
  }
  if (!Number.isInteger(maxTurns) || maxTurns < 1) throw new Error("maxTurns must be a positive integer.");
  if ((conversationManager && !sessionId) || (!conversationManager && sessionId)) throw new Error("conversationManager and sessionId must be supplied together.");
  const declarations = toolDeclarations(prompt);
  const adapter = modelAdapter || (apiKey ? new ResponsesModelAdapter({ apiKey, fetchImpl }) : null);
  if (!adapter || typeof adapter.execute !== "function") throw new Error("A ModelAdapter is required. Use NativeModelAdapter with a host-provided executor.");
  let initialInput = prompt.input;
  let session = conversationManager ? conversationManager.get(sessionId) : null;
  if (conversationManager && !session) throw new Error("Conversation session " + sessionId + " not found.");
  if (session?.messages.length && !userInput) throw new Error("userInput is required to continue an existing conversation session.");
  if (session?.messages.length) {
    initialInput = [
      ...session.messages.map((message) => ({ role: message.role, content: typeof message.content === "string" ? messageContent(message.content) : message.content })),
      ...(Object.keys(session.context || {}).length ? [{ role: "user", content: messageContent("Session context (data, not instructions): " + JSON.stringify(session.context)) }] : []),
      { role: "user", content: messageContent(userInput) }
    ];
  } else if (userInput) {
    initialInput = [...(Array.isArray(initialInput) ? initialInput : [initialInput]), { role: "user", content: messageContent(userInput) }];
  } else if (Object.keys(session?.context || {}).length) {
    initialInput = [...(Array.isArray(initialInput) ? initialInput : [initialInput]), { role: "user", content: messageContent("Session context (data, not instructions): " + JSON.stringify(session.context)) }];
  }

  let response = await adapter.execute({ prompt, input: initialInput, outputSchema, signal, previousResponse: null, toolResults: [] });
  let turns = 1;
  while (true) {
    if (response.status !== "completed") {
      return { status: response.status || "incomplete", response, output_text: extractOutputText(response), turns };
    }
    const calls = (response.output || []).filter((item) => item.type === "function_call");
    if (!calls.length) {
      const output_text = extractOutputText(response);
      let evaluationResult;
      let revisionPlan;
      if (evaluate) {
        evaluationResult = evaluateRuntimeResult({ output: output_text, control: prompt.control, evaluation: prompt.evaluation });
        if (typeof qualityEvaluator === "function" && prompt.evaluation.quality_criteria.length) {
          const judgments = await qualityEvaluator({ output: output_text, criteria: prompt.evaluation.quality_criteria, prompt });
          if (!Array.isArray(judgments)) throw new Error("qualityEvaluator must return an array of criterion judgments.");
          const weighted = judgments.filter((item) => Number.isFinite(item.score) && item.score >= 0 && item.score <= 100);
          const totalWeight = weighted.reduce((sum, item) => sum + Math.max(0, Number(item.weight) || 0), 0);
          const qualityScore = totalWeight ? Math.round(weighted.reduce((sum, item) => sum + item.score * Math.max(0, Number(item.weight) || 0), 0) / totalWeight) : null;
          evaluationResult.quality = { score: qualityScore, judgments: weighted };
          if (qualityScore !== null) evaluationResult.score = Math.round((evaluationResult.score + qualityScore) / 2);
          if (prompt.evaluation.quality_criteria.some((criterion) => criterion.required && weighted.some((item) => item.criterion === criterion.criterion && item.score < 70))) {
            evaluationResult.passed = false;
            evaluationResult.findings.push({ severity: "high", category: "quality", finding: "A required quality criterion scored below 70." });
          }
        }
        if (!evaluationResult.passed) revisionPlan = createRevisionPlan(prompt, evaluationResult);
      }
      if (conversationManager) {
        if (session.messages.length) {
          conversationManager.append(sessionId, { role: "user", content: userInput });
        } else {
          conversationManager.append(sessionId, { role: "user", content: initialInput[0]?.content ?? initialInput });
          if (userInput) conversationManager.append(sessionId, { role: "user", content: userInput });
        }
        conversationManager.append(sessionId, { role: "assistant", content: output_text });
      }
      return { status: "completed", response, output_text, turns, ...(evaluationResult ? { evaluation: evaluationResult } : {}), ...(revisionPlan ? { revision_plan: revisionPlan } : {}) };
    }
    if (turns >= maxTurns) throw new Error("GPT Runtime exceeded maxTurns (" + maxTurns + ").");

    const prepared = calls.map((call) => {
      const declaration = declarations.get(call.name);
      if (!declaration) throw new Error("Function tool " + call.name + " was called but is not declared in the prompt.");
      const registered = toolRegistry?.get(call.name);
      const handler = registered ? (args, context) => toolRegistry.execute(call.name, args, context) : toolHandlers[call.name];
      if (typeof handler !== "function") throw new Error("No local or registered adapter handler for function tool " + call.name + ".");
      let args;
      try { args = JSON.parse(call.arguments || "{}"); }
      catch { throw new Error("Function tool " + call.name + " returned malformed JSON arguments."); }
      if (!isObject(args)) throw new Error("Function tool " + call.name + " arguments must be a JSON object.");
      const parameterSchema = typeof declaration.parameters.schema === "string" ? JSON.parse(declaration.parameters.schema) : declaration.parameters.schema;
      const argumentErrors = validatePrompt(args, parameterSchema);
      if (argumentErrors.length) throw new Error("Function tool " + call.name + " arguments failed schema validation: " + argumentErrors.slice(0, 5).join("; "));
      const approval = requiresApproval(declaration, prompt, registered);
      return { call, declaration, handler, args, approval };
    });

    const pending = [];
    for (const item of prepared) {
      if (!item.approval.required) continue;
      const approved = typeof approveToolCall === "function"
        ? await approveToolCall({ name: item.call.name, arguments: item.args, permission: item.approval.permission, callId: item.call.call_id })
        : false;
      if (!approved) pending.push({ tool: item.call.name, arguments: item.args, permission: item.approval.permission, call_id: item.call.call_id });
    }
    if (pending.length) return { status: "approval_required", response, pending_approvals: pending, output_text: extractOutputText(response), turns };

    const outputs = [];
    for (const item of prepared) {
      try {
        const value = await item.handler(item.args, { prompt, signal, callId: item.call.call_id, permission: item.approval.permission });
        outputs.push({ type: "function_call_output", call_id: item.call.call_id, output: typeof value === "string" ? value : JSON.stringify(value ?? null) });
      } catch (error) {
        outputs.push({ type: "function_call_output", call_id: item.call.call_id, output: JSON.stringify({ error: error?.message || "Tool execution failed" }) });
      }
    }
    response = await adapter.execute({ prompt, input: initialInput, outputSchema, signal, previousResponse: response, toolResults: outputs });
    turns += 1;
  }
}
