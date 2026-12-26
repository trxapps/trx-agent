# TRX Agent Prompt Compiler

Internal prompt contract version: **2.0.0**.

## Files
- `agent-schema.json`: canonical prompt contract.
- `elements.json`: element taxonomy.
- `rules.json`: validation, safety, and API compatibility rules.
- `workflows.json`: create, understand, audit, and revise workflows.
- `src/prompt-compiler.mjs`: Responses API compiler and optional HTTP transport.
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
