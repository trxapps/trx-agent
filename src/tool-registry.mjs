const VALID_PERMISSIONS = new Set(["read_only", "write", "external_side_effect"]);
const VALID_KINDS = new Set(["local", "external"]);

export class ToolRegistry {
  #tools = new Map();
  register(name, handler, metadata = {}) {
    if (typeof name !== "string" || !/^[a-zA-Z][a-zA-Z0-9_.-]{1,127}$/.test(name)) throw new Error("Tool name must be a stable namespaced identifier.");
    if (typeof handler !== "function") throw new Error("Tool handler must be a function.");
    if (this.#tools.has(name)) throw new Error("Tool " + name + " is already registered.");
    const permission = metadata.permission || "read_only";
    const kind = metadata.kind || "local";
    if (!VALID_PERMISSIONS.has(permission)) throw new Error("Invalid tool permission.");
    if (!VALID_KINDS.has(kind)) throw new Error("Invalid tool kind.");
    this.#tools.set(name, Object.freeze({ name, handler, permission, kind, description: metadata.description || "" }));
    return this;
  }
  get(name) { return this.#tools.get(name) || null; }
  has(name) { return this.#tools.has(name); }
  list() { return [...this.#tools.values()].map(({ handler, ...metadata }) => metadata); }
  async execute(name, args, context) {
    const tool = this.get(name);
    if (!tool) throw new Error("Tool " + name + " is not registered.");
    return tool.handler(args, context);
  }
}
