import { compilePrompt, sendResponsesRequest } from "./prompt-compiler.mjs";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

export function validatePrompt(value, schema) {
  const errors = [];
  function visit(data, rule, path) {
    if (!rule || typeof rule !== "object") { errors.push(path + ": invalid schema node"); return; }
    const types = Array.isArray(rule.type) ? rule.type : [rule.type];
    const validType = types.some((type) => type === "null" ? data === null : type === "array" ? Array.isArray(data) : type === "object" ? isObject(data) : type === "integer" ? Number.isInteger(data) : type === "number" ? typeof data === "number" && Number.isFinite(data) : type === "string" ? typeof data === "string" : type === "boolean" ? typeof data === "boolean" : true);
    if (!validType) { errors.push(path + ": expected " + types.join("|")); return; }
    if (rule.enum && !rule.enum.includes(data)) errors.push(path + ": value is not in enum");
    if (isObject(data) && rule.type === "object") {
      for (const key of rule.required || []) if (!own(data, key)) errors.push(path + "." + key + ": required property missing");
      for (const [key, child] of Object.entries(data)) {
        if (!own(rule.properties || {}, key)) {
          if (rule.additionalProperties === false) errors.push(path + "." + key + ": unexpected property");
        } else visit(child, rule.properties[key], path + "." + key);
      }
    }
    if (Array.isArray(data) && rule.type === "array" && rule.items) data.forEach((item, index) => visit(item, rule.items, path + "[" + index + "]"));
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

function requiresApproval(tool, prompt) {
  const sideEffect = tool.permission !== "read_only";
  return tool.approval_required || (sideEffect && prompt.tools.permissions.require_approval_for_side_effects);
}

export async function runAgent({
  prompt, schema, apiKey, fetchImpl, toolHandlers = {}, approveToolCall,
  outputSchema, maxTurns = 8, signal
} = {}) {
  if (!schema) throw new Error("agent-schema.json v2.0.0 is required.");
  const validationErrors = validatePrompt(prompt, schema);
  if (validationErrors.length) {
    const error = new Error("Prompt contract validation failed: " + validationErrors.slice(0, 8).join("; "));
    error.validationErrors = validationErrors;
    throw error;
  }
  if (!Number.isInteger(maxTurns) || maxTurns < 1) throw new Error("maxTurns must be a positive integer.");
  const declarations = toolDeclarations(prompt);
  const baseRequest = compilePrompt(prompt, { outputSchema });
  let response = await sendResponsesRequest(baseRequest, { apiKey, fetchImpl });
  let turns = 1;

  while (true) {
    if (response.status !== "completed") {
      return { status: response.status || "incomplete", response, output_text: extractOutputText(response), turns };
    }
    const calls = (response.output || []).filter((item) => item.type === "function_call");
    if (!calls.length) {
      return { status: "completed", response, output_text: extractOutputText(response), turns };
    }
    if (turns >= maxTurns) throw new Error("GPT Runtime exceeded maxTurns (" + maxTurns + ").");

    const prepared = calls.map((call) => {
      const declaration = declarations.get(call.name);
      if (!declaration) throw new Error("Function tool " + call.name + " was called but is not declared in the prompt.");
      const handler = toolHandlers[call.name];
      if (typeof handler !== "function") throw new Error("No local handler registered for function tool " + call.name + ".");
      let args;
      try { args = JSON.parse(call.arguments || "{}"); }
      catch { throw new Error("Function tool " + call.name + " returned malformed JSON arguments."); }
      if (!isObject(args)) throw new Error("Function tool " + call.name + " arguments must be a JSON object.");
      const parameterSchema = typeof declaration.parameters.schema === "string" ? JSON.parse(declaration.parameters.schema) : declaration.parameters.schema;
      const argumentErrors = validatePrompt(args, parameterSchema);
      if (argumentErrors.length) throw new Error("Function tool " + call.name + " arguments failed schema validation: " + argumentErrors.slice(0, 5).join("; "));
      return { call, declaration, handler, args };
    });

    const pending = [];
    for (const item of prepared) {
      if (!requiresApproval(item.declaration, prompt)) continue;
      const approved = typeof approveToolCall === "function"
        ? await approveToolCall({ name: item.call.name, arguments: item.args, permission: item.declaration.permission, callId: item.call.call_id })
        : false;
      if (!approved) pending.push({ tool: item.call.name, arguments: item.args, permission: item.declaration.permission, call_id: item.call.call_id });
    }
    if (pending.length) {
      return { status: "approval_required", response, pending_approvals: pending, output_text: extractOutputText(response), turns };
    }

    const outputs = [];
    for (const item of prepared) {
      try {
        const value = await item.handler(item.args, { prompt, signal, callId: item.call.call_id });
        outputs.push({ type: "function_call_output", call_id: item.call.call_id, output: typeof value === "string" ? value : JSON.stringify(value ?? null) });
      } catch (error) {
        outputs.push({ type: "function_call_output", call_id: item.call.call_id, output: JSON.stringify({ error: error?.message || "Tool execution failed" }) });
      }
    }

    const nextRequest = { ...baseRequest, previous_response_id: response.id, input: outputs };
    response = await sendResponsesRequest(nextRequest, { apiKey, fetchImpl });
    turns += 1;
  }
}
