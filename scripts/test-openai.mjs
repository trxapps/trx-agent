import { readFileSync } from "node:fs";
import { runAgent } from "../src/gpt-runtime.mjs";

const apiKey = process.env.OPENAI_API_KEY;
const model = process.env.OPENAI_MODEL;
if (!apiKey || !model) throw new Error("Set OPENAI_API_KEY and OPENAI_MODEL to run the live API smoke test.");

const prompt = JSON.parse(readFileSync(new URL("../examples/minimal-prompt.json", import.meta.url), "utf8"));
const schema = JSON.parse(readFileSync(new URL("../agent-schema.json", import.meta.url), "utf8"));
prompt.openai.model = model;
prompt.input.text = ["Reply with READY."];
const result = await runAgent({ prompt, schema, apiKey, maxTurns: 2 });
if (result.status !== "completed" || result.output_text.trim() !== "READY" || !result.evaluation?.passed) {
  throw new Error("Unexpected GPT Runtime result: " + JSON.stringify({ status: result.status, output: result.output_text, evaluation: result.evaluation, response_id: result.response?.id }));
}
console.log(JSON.stringify({ ok: true, runtime: "1.0.0", schema: "2.0.0", id: result.response.id, status: result.status, output: result.output_text, evaluation: result.evaluation }, null, 2));
