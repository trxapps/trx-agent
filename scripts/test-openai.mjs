import { compilePrompt, sendResponsesRequest } from "../src/prompt-compiler.mjs";

const apiKey = process.env.OPENAI_API_KEY;
const model = process.env.OPENAI_MODEL;
if (!apiKey || !model) throw new Error("Set OPENAI_API_KEY and OPENAI_MODEL to run the live API smoke test.");

const prompt = {
  schema: "trx-agent-prompt", version: "2.0.0",
  metadata: { id: "trx-agent-live-smoke" },
  instructions: { role: "Integration test assistant", persona: "Concise", responsibility: [], task: "Return the exact word READY and nothing else.", objectives: [], priorities: [], behavior: [], decision_rules: [], execution_rules: [], completion_criteria: [] },
  context: { purpose: "Verify Responses API request compatibility." },
  input: { text: ["Reply with READY."], images: [], audio: [], video: [], files: [], structured_data: { payload: null }, variables: { values: [] } },
  content: { semantic_requirements: ["The response must be READY."] },
  visual_direction: {}, execution: {}, control: { constraints: { must_include: ["READY"], must_exclude: [] } },
  tools: { available_tools: [] }, output: { openai_text_format: { type: "text", name: null, strict: false } },
  revision: { enabled: false },
  openai: { api: "responses", model, store: false, reasoning_effort: "not_set", response_format_mode: "text", metadata: { environment: "integration-test" } }
};

const response = await sendResponsesRequest(compilePrompt(prompt), { apiKey });
const output = (response.output || []).flatMap((item) => item.content || []).filter((item) => item.type === "output_text").map((item) => item.text).join("").trim();
if (response.status !== "completed" || output !== "READY") throw new Error("Unexpected API response: " + JSON.stringify({ status: response.status, output, id: response.id }));
console.log(JSON.stringify({ ok: true, id: response.id, status: response.status, output }, null, 2));
