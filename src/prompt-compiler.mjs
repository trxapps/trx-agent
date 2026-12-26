const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => Array.isArray(v) && v.length > 0;

function strictSchema(schema, label) {
  if (!isObject(schema) || schema.type !== "object") throw new Error(label + " must be an object JSON Schema.");
  function visit(node, path) {
    if (!isObject(node)) throw new Error(label + " has an invalid node at " + path);
    if (node.type === "object") {
      if (node.additionalProperties !== false) throw new Error(label + " must set additionalProperties=false at " + path);
      const keys = Object.keys(node.properties || {});
      if (!Array.isArray(node.required) || keys.some((key) => !node.required.includes(key))) throw new Error(label + " must require every property at " + path);
      for (const [key, child] of Object.entries(node.properties || {})) visit(child, path + "." + key);
    }
    if (node.type === "array") visit(node.items, path + "[]");
  }
  visit(schema, "$");
}

function buildInstructions(p) {
  const i = p.instructions;
  const lines = [];
  if (i.role) lines.push("Role: " + i.role);
  if (i.persona) lines.push("Persona: " + i.persona);
  for (const [label, values] of [["Responsibilities", i.responsibility], ["Objectives", i.objectives], ["Priorities", i.priorities], ["Behavior", i.behavior], ["Decision rules", i.decision_rules], ["Execution rules", i.execution_rules], ["Completion criteria", i.completion_criteria]]) {
    if (nonEmpty(values)) lines.push(label + ":\n- " + values.join("\n- "));
  }
  if (i.task) lines.push("Task: " + i.task);
  lines.push("Context:\n" + JSON.stringify(p.context));
  lines.push("Content specification:\n" + JSON.stringify(p.content));
  lines.push("Visual direction:\n" + JSON.stringify(p.visual_direction));
  lines.push("Execution direction:\n" + JSON.stringify(p.execution));
  lines.push("Constraints and trust boundaries:\n" + JSON.stringify(p.control));
  lines.push("Output contract:\n" + JSON.stringify(p.output));
  if (p.revision.enabled) lines.push("Revision invariants:\n" + JSON.stringify(p.revision));
  return lines.join("\n\n");
}

function buildInput(p) {
  const content = p.input.text.map((text) => ({ type: "input_text", text }));
  for (const asset of p.input.images) {
    if (!asset.uri) throw new Error("Every image input requires uri.");
    const item = { type: "input_image" };
    if (asset.uri.startsWith("https://") || asset.uri.startsWith("data:")) item.image_url = asset.uri;
    else if (asset.uri.startsWith("file_")) item.file_id = asset.uri;
    else throw new Error("Image uri must be HTTPS, a data URL, or a Files API file_id.");
    if (["low", "high", "auto"].includes(asset.detail)) item.detail = asset.detail;
    content.push(item);
  }
  if (nonEmpty(p.input.audio)) throw new Error("Audio requires an explicit adapter; refusing to drop input.");
  if (nonEmpty(p.input.video)) throw new Error("Video requires an explicit adapter; refusing to drop input.");
  if (nonEmpty(p.input.files)) throw new Error("Files require an explicit adapter; refusing to drop input.");
  if (p.input.structured_data.payload !== null) content.push({ type: "input_text", text: "Structured data:\n" + JSON.stringify(p.input.structured_data.payload) });
  if (nonEmpty(p.input.variables.values)) content.push({ type: "input_text", text: "Variables:\n" + JSON.stringify(p.input.variables.values) });
  if (!content.length) throw new Error("At least one text or image input is required.");
  return [{ role: "user", content }];
}

function buildTools(p) {
  return p.tools.available_tools.map((tool) => {
    if (tool.type === "web_search") return { type: "web_search" };
    if (tool.type !== "function") throw new Error("Tool type " + tool.type + " requires a dedicated adapter.");
    const parameters = typeof tool.parameters.schema === "string" ? JSON.parse(tool.parameters.schema) : tool.parameters.schema;
    if (!isObject(parameters) || parameters.type !== "object") throw new Error("Function tool " + tool.name + " requires parameters.schema.");
    if (tool.strict) strictSchema(parameters, "Function tool " + tool.name);
    return { type: "function", name: tool.name, description: tool.description, parameters, strict: tool.strict };
  });
}

function buildTextFormat(p, schema) {
  const mode = p.openai.response_format_mode;
  if (mode === "text") return undefined;
  if (mode === "json_mode") return { type: "json_object" };
  if (mode !== "structured_outputs") throw new Error("Unsupported response format mode: " + mode);
  const config = p.output.openai_text_format;
  if (config.type !== "json_schema" || !config.name) throw new Error("Structured Outputs requires type=json_schema and a name.");
  if (!isObject(schema)) throw new Error("Pass an inline outputSchema object to compilePrompt().");
  if (config.strict) strictSchema(schema, "Output schema");
  return { type: "json_schema", name: config.name, strict: config.strict, schema };
}

export function compilePrompt(p, options = {}) {
  if (!isObject(p) || p.schema !== "trx-agent-prompt" || p.version !== "2.0.0") throw new Error("Expected TRX Agent Prompt Specification v2.0.0.");
  if (p.openai.api !== "responses") throw new Error("Base compiler supports only the Responses API.");
  if (!p.openai.model) throw new Error("openai.model is required.");
  if (!p.instructions.task && !nonEmpty(p.instructions.objectives)) throw new Error("Provide instructions.task or at least one objective.");
  const request = { model: p.openai.model, instructions: buildInstructions(p), input: buildInput(p), store: p.openai.store };
  const tools = buildTools(p);
  if (tools.length) request.tools = tools;
  const format = buildTextFormat(p, options.outputSchema);
  if (format) request.text = { format };
  if (p.openai.reasoning_effort !== "not_set") request.reasoning = { effort: p.openai.reasoning_effort };
  const metadata = {};
  for (const [key, value] of Object.entries(p.openai.metadata)) if (typeof value === "string" && value) metadata[key] = value;
  if (p.metadata.id) metadata.prompt_id = p.metadata.id;
  metadata.prompt_spec_version = p.version;
  if (Object.keys(metadata).length) request.metadata = metadata;
  return request;
}

export async function sendResponsesRequest(request, { apiKey, fetchImpl = fetch } = {}) {
  if (!apiKey) throw new Error("OPENAI_API_KEY is required.");
  const response = await fetchImpl("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(request)
  });
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body?.error?.message || "OpenAI API HTTP " + response.status);
    error.status = response.status;
    error.response = body;
    throw error;
  }
  return body;
}
