import { readFileSync } from "node:fs";
import { compilePrompt, sendResponsesRequest } from "../src/prompt-compiler.mjs";

const apiKey = process.env.OPENAI_API_KEY;
const model = process.env.OPENAI_MODEL;
if (!apiKey || !model) throw new Error("Set OPENAI_API_KEY and OPENAI_MODEL to run the live API smoke test.");

const prompt = JSON.parse(readFileSync(new URL("../examples/minimal-prompt.json", import.meta.url), "utf8"));
prompt.openai.model = model;
prompt.input.text = ["Reply with READY."];
const response = await sendResponsesRequest(compilePrompt(prompt), { apiKey });
const output = (response.output || []).flatMap((item) => item.content || []).filter((item) => item.type === "output_text").map((item) => item.text).join("").trim();
if (response.status !== "completed" || output !== "READY") throw new Error("Unexpected API response: " + JSON.stringify({ status:response.status, output, id:response.id }));
console.log(JSON.stringify({ ok:true, id:response.id, status:response.status, output }, null, 2));
