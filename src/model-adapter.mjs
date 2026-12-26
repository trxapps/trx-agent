import { compilePrompt, sendResponsesRequest } from "./prompt-compiler.mjs";

export class ModelAdapter {
  async execute() {
    throw new Error("ModelAdapter subclasses must implement execute.");
  }
}

export class NativeModelAdapter extends ModelAdapter {
  constructor(hostExecutor) {
    super();
    if (typeof hostExecutor !== "function") throw new Error("A host executor is required.");
    this.hostExecutor = hostExecutor;
  }

  async execute(request) {
    const result = await this.hostExecutor(request);
    if (!result || typeof result !== "object" || typeof result.output_text !== "string") {
      throw new Error("Host executor must return an object with string output_text.");
    }
    const output = [];
    if (result.output_text) output.push({ type: "message", content: [{ type: "output_text", text: result.output_text }] });
    for (const call of result.tool_calls || []) {
      if (!call || typeof call.id !== "string" || typeof call.name !== "string") {
        throw new Error("Host tool calls require string id and name.");
      }
      output.push({
        type: "function_call",
        call_id: call.id,
        name: call.name,
        arguments: typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {})
      });
    }
    return { id: result.id || null, status: result.status || "completed", output, output_text: result.output_text, host: result };
  }
}

export class ResponsesModelAdapter extends ModelAdapter {
  constructor({ apiKey, fetchImpl } = {}) {
    super();
    if (!apiKey) throw new Error("ResponsesModelAdapter requires an API key.");
    this.apiKey = apiKey;
    this.fetchImpl = fetchImpl;
  }

  async execute({ prompt, input, previousResponse, toolResults, outputSchema }) {
    const request = previousResponse
      ? { previous_response_id: previousResponse.id, input: toolResults }
      : { ...compilePrompt(prompt, { outputSchema }), ...(input ? { input } : {}) };
    return sendResponsesRequest(request, { apiKey: this.apiKey, fetchImpl: this.fetchImpl });
  }
}
