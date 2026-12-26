# TRX Agent Runtime

Runtime release: **1.0.0**. Canonical prompt contract: **agent-schema.json v2.0.0**.

## Architecture

- **GPT Native (host-provided)** is the primary model executor.
- **ModelAdapter** separates model execution from runtime orchestration.
- **GPT Runtime** validates prompts, manages the tool loop, approvals, and output evaluation.
- **ConversationManager** manages bounded in-memory conversation sessions.
- **ToolRegistry** exposes explicitly registered local/external handlers.
- **Runtime Evaluation** performs deterministic checks and creates revision plans.
- **ResponsesModelAdapter** is optional and can be used when an application intentionally supplies an OpenAI API key.

The runtime does not require `OPENAI_API_KEY` or `OPENAI_MODEL`. The ChatGPT host must supply a callable executor to `NativeModelAdapter`; repository JavaScript cannot independently invoke ChatGPT's internal model runtime.

## Files

- `agent-schema.json`: canonical prompt contract.
- `elements.json`, `rules.json`, `workflows.json`: companion catalogs.
- `src/model-adapter.mjs`: adapter contract, host-native adapter, optional Responses adapter.
- `src/gpt-runtime.mjs`: prompt validation, orchestration, function-call loop, approval gates.
- `src/conversation-manager.mjs`: in-memory session, history, context and expiry management.
- `src/tool-registry.mjs`: explicit local and external adapter registry.
- `src/runtime-evaluation.mjs`: deterministic checks and revision planning.
- `src/prompt-compiler.mjs`: optional Responses API request compiler and transport.
- `test/`: offline runtime and host-adapter contract tests.

## Local verification

Requires Node.js 20 or later. No third-party dependency or network credential is needed.

```bash
npm test
npm run test:host
```

## Host integration (primary path)

The host integration passes model execution to the runtime through an injected adapter:

```js
import { readFile } from "node:fs/promises";
import { NativeModelAdapter, runAgent } from "./src/index.mjs";

const prompt = JSON.parse(await readFile("./examples/minimal-prompt.json", "utf8"));
const schema = JSON.parse(await readFile("./agent-schema.json", "utf8"));

// The hostExecutor is supplied by the ChatGPT host integration.
// It must return { status?, output_text, tool_calls? }.
const modelAdapter = new NativeModelAdapter(async (request) => {
  return hostProvidedGptExecutor(request);
});

const result = await runAgent({ prompt, schema, modelAdapter });
console.log(result.status, result.output_text);
```

A host executor receives the prompt, current input, previous adapter response, tool results, output schema, and abort signal. It returns a normalized result:
- `output_text`: required string.
- `tool_calls`: optional array of `{ id, name, arguments }`; arguments may be an object or JSON string.
- `status`: optional status string, defaults to `completed`.

The runtime validates each tool name and argument schema, checks permissions, requests approval for configured side effects, executes only registered handlers, and returns tool results to the adapter on the next turn. The host is responsible for actual GPT model execution and any platform-specific multimodal handling.

## Optional Responses API adapter

Responses API is not the default executor. Use it only when an application explicitly wants API-based execution and provides credentials:

```js
import { ResponsesModelAdapter, runAgent } from "./src/index.mjs";

const modelAdapter = new ResponsesModelAdapter({
  apiKey: process.env.OPENAI_API_KEY
});
const result = await runAgent({ prompt, schema, modelAdapter });
```

This optional adapter still uses the prompt's `openai.model` mapping. The native host adapter does not require a model identifier; the prompt may set `openai.model` to `null` and `openai.api` to `not_selected`.

## Runtime contract and safety

- Runtime release version **1.0.0** and prompt schema version **2.0.0** are independent.
- Invalid or unknown prompt properties fail before model execution.
- Function arguments are validated against the prompt's declared JSON Schema before a handler is called.
- Tool permission is the stricter of the prompt declaration and registry metadata.
- Write and external-side-effect tools require explicit approval when configured. If any call in a response is pending approval, no calls from that response execute.
- `maxTurns` bounds the model/tool loop (default: 8).
- Tool handlers own their credentials and authorization checks.
- Native host integration does not imply that a Node.js process can access ChatGPT's internal model without a host bridge.

## Conversation sessions

```js
import { ConversationManager, runAgent } from "./src/index.mjs";

const conversations = new ConversationManager({ maxMessages: 40, ttlMs: 86_400_000 });
conversations.create({ id: "session-1", context: { workspace: "trx" } });
await runAgent({ prompt, schema, modelAdapter, conversationManager: conversations, sessionId: "session-1" });
await runAgent({ prompt, schema, modelAdapter, conversationManager: conversations, sessionId: "session-1", userInput: "Continue the task" });
```

ConversationManager v1 is in-memory only. Use an application-owned persistent store for durable or multi-instance deployments.

## Tool registry and evaluation

```js
import { ToolRegistry } from "./src/index.mjs";

const tools = new ToolRegistry();
tools.register("catalog.lookup", async ({ sku }) => catalogLookup(sku), {
  kind: "external",
  permission: "read_only"
});
```

Evaluation retains deterministic must-include/must-exclude/length checks. An optional `qualityEvaluator` can score declared criteria. Failures create a revision plan; output is never silently rewritten.
