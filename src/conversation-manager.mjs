const clone = (value) => structuredClone(value);

export class ConversationManager {
  #sessions = new Map();
  constructor({ maxMessages = 40, ttlMs = 24 * 60 * 60 * 1000, now = () => Date.now() } = {}) {
    if (!Number.isInteger(maxMessages) || maxMessages < 2) throw new Error("maxMessages must be an integer >= 2.");
    this.maxMessages = maxMessages;
    this.ttlMs = ttlMs;
    this.now = now;
  }
  create({ id, context = {} } = {}) {
    const sessionId = id || crypto.randomUUID();
    if (this.#sessions.has(sessionId)) throw new Error("Session " + sessionId + " already exists.");
    const session = { id: sessionId, context: clone(context), messages: [], createdAt: this.now(), updatedAt: this.now() };
    this.#sessions.set(sessionId, session);
    return clone(session);
  }
  get(id) {
    const session = this.#sessions.get(id);
    if (!session) return null;
    if (this.ttlMs > 0 && this.now() - session.updatedAt > this.ttlMs) { this.#sessions.delete(id); return null; }
    return clone(session);
  }
  append(id, message) {
    const session = this.#sessions.get(id);
    if (!session || (this.ttlMs > 0 && this.now() - session.updatedAt > this.ttlMs)) {
      this.#sessions.delete(id);
      throw new Error("Conversation session " + id + " not found or expired.");
    }
    if (!message || !["user", "assistant"].includes(message.role)) throw new Error("Conversation message role must be user or assistant.");
    if (!(typeof message.content === "string" || Array.isArray(message.content))) throw new Error("Conversation message content must be text or Responses content items.");
    session.messages.push({ role: message.role, content: clone(message.content), createdAt: this.now() });
    if (session.messages.length > this.maxMessages) session.messages.splice(0, session.messages.length - this.maxMessages);
    session.updatedAt = this.now();
    return clone(session);
  }
  updateContext(id, patch) {
    const session = this.#sessions.get(id);
    if (!session) throw new Error("Conversation session " + id + " not found.");
    session.context = { ...session.context, ...clone(patch) };
    session.updatedAt = this.now();
    return clone(session);
  }
  delete(id) { return this.#sessions.delete(id); }
  list() { return [...this.#sessions.keys()].map((id) => this.get(id)).filter(Boolean); }
  clear() { this.#sessions.clear(); }
}
