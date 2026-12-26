# TRX Agent Runtime

Runtime release: **1.0.0**. Canonical prompt contract: **agent-schema.json v2.0.0**.

Internal prompt contract version: **2.0.0**.

## Files
- `agent-schema.json`: canonical prompt contract.
- `elements.json`: element taxonomy.
- `rules.json`: validation, safety, and API compatibility rules.
- `workflows.json`: create, understand, audit, and revise workflows.
- `src/prompt-compiler.mjs`: Responses API compiler and optional HTTP transport.
- `src/gpt-runtime.mjs`: validated GPT execution and function-call loop.
- `src/conversation-manager.mjs`: in-memory session, history, context and expiry management.
- `src/tool-registry.mjs`: explicit local and external adapter registry.
- `src/runtime-evaluation.mjs`: deterministic checks and revision planning.
- `test/`: offline tests.
- `scripts/test-openai.mjs`: opt-in live API smoke test.

## Local tests
Requires Node.js 20 or later; no third-party dependency.

```bash
npm test
```

## Compile
```js
import { compilePrompt } from "./src/prompt-compiler.mjs";
const requestBody = compilePrompt(promptSpecification);
```

For Structured Outputs pass the resolved inline schema as `{ outputSchema }`. The compiler does not fetch `schema_uri` automatically; resolve trusted schemas in application code.

## Live API smoke test
This sends one request and incurs normal API usage:

```bash
OPENAI_API_KEY="..." OPENAI_MODEL="your-enabled-model-id" npm run test:openai
```

Never commit API keys. Use environment variables or a secret manager.

## Current support
Text and image inputs; function calling; built-in `web_search`; text, JSON mode, and strict Structured Outputs; reasoning effort, storage setting, and metadata. Audio, video, generic file inputs, remote MCP, computer, image generation, and other tool types are explicitly rejected until dedicated adapters exist. The compiler never silently drops unsupported input.

**Compatibility boundary:** `agent-schema.json` is an internal prompt contract, not a raw OpenAI request body. The compiler maps supported fields to the Responses API.


## GPT Runtime v1.0.0

The runtime validates the full prompt object against the checked-in JSON Schema, compiles it with `src/prompt-compiler.mjs`, executes it through OpenAI Responses API, and manages local function-tool calls until a final response is returned.

### Runtime usage

```js
import { readFile } from "node:fs/promises";
import { runAgent } from "./src/gpt-runtime.mjs";

const prompt = JSON.parse(await readFile("./examples/minimal-prompt.json", "utf8"));
const schema = JSON.parse(await readFile("./agent-schema.json", "utf8"));
const result = await runAgent({
  prompt,
  schema,
  apiKey: process.env.OPENAI_API_KEY,
  toolHandlers: {
    // Register only application-owned functions here.
    // lookup_product: async ({ sku }) => findProductBySku(sku)
  }
});
console.log(result.status, result.output_text);
```

### Runtime contract and safety
- Runtime release version is **1.0.0**; prompt schema remains **2.0.0**. They are intentionally independent versions.
- A schema is required at runtime; invalid or unknown prompt properties fail before any API request.
- Function tools are executed only through explicitly registered local handlers. A model cannot execute arbitrary function names or remote tools.
- Function arguments are parsed as JSON and validated against the declared parameter schema before a handler is called.
- Tools marked for approval, and non-read-only tools when `require_approval_for_side_effects` is enabled, return `status: "approval_required"` unless the caller's `approveToolCall` callback explicitly approves them.
- If any call in a response requires approval, no calls from that response are executed until approval is resolved.
- `maxTurns` bounds the Responses/tool loop (default: 8). Provider errors are surfaced by the transport.
- Tool handlers are application code; keep credentials and authorization checks inside those handlers. Never expose the OpenAI API key to browsers.
- This v1 runtime supports the compiler's existing text/image inputs and function/web-search configuration. Audio, video, generic file input, MCP, computer use, and image generation still need dedicated adapters.

The runtime returns `{ status, response, output_text, turns }`; an approval pause additionally returns `pending_approvals`. A non-completed provider status is returned without being misreported as success.

### Conversation sessions

```js
import { ConversationManager, runAgent } from "./src/index.mjs";
const conversations = new ConversationManager({ maxMessages: 40, ttlMs: 86_400_000 });
conversations.create({ id: "session-1", context: { workspace: "trx" } });
await runAgent({ prompt, schema, apiKey: process.env.OPENAI_API_KEY, conversationManager: conversations, sessionId: "session-1" });
await runAgent({ prompt, schema, apiKey: process.env.OPENAI_API_KEY, conversationManager: conversations, sessionId: "session-1", userInput: "Continue the task" });
```

ConversationManager v1 stores sessions in process memory only. Use an application-owned persistent adapter (database/Redis) for multi-instance or durable deployments; do not treat this in-memory store as durable storage.

### Tool registry and evaluation

Register only explicitly trusted handlers with names declared in the prompt. Local and external integrations use the same adapter boundary:

```js
import { ToolRegistry } from "./src/index.mjs";
const tools = new ToolRegistry();
tools.register("catalog.lookup", async ({ sku }) => catalogLookup(sku), { kind: "external", permission: "read_only" });
```

The runtime validates tool arguments, enforces the stricter permission between the prompt declaration and registry metadata, and asks for approval before configured side effects. Evaluation runs deterministic must-include/must-exclude/length checks. An optional `qualityEvaluator` callback can score declared criteria; failures create a revision plan, but never silently rewrite output or change the prompt. Human review remains explicit.
