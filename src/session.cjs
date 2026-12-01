const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { isSource, samePath } = require("./project.cjs");
const { retryable } = require("./store.cjs");

async function* simulatedAnswer({ question, source }, { signal, delayMs = 3000, fail = false }) {
  await delay(delayMs / 2, undefined, { signal });
  if (fail) throw new Error("Simulated answer failure.");
  yield source ? "The selected passage reads “" + source.quote + "”." : "You asked “" + question + "”.";
  await delay(delayMs / 2, undefined, { signal });
  yield source ? "\n\nThe citation opens this passage on page " + (source.pageIndex + 1) + "." : "\n\nThis conversation started without a PDF passage.";
}

function findTurn(snapshot, chatId, turnId) {
  return snapshot.conversations.find(chat => chat.id === chatId)?.turns.find(turn => turn.id === turnId);
}

class Session {
  constructor(store, { generate = simulatedAnswer, delayMs = () => 3000, changed = () => {}, completed = () => {}, report = () => {} } = {}) {
    this.store = store;
    this.generate = generate;
    this.delayMs = delayMs;
    this.changed = changed;
    this.completed = completed;
    this.report = report;
    this.jobs = new Map();
    this.closed = false;
  }

  get conversations() { return this.store.snapshot.conversations; }
  chat(id) { return this.conversations.find(chat => chat.id === id); }

  async submit(chatId, source, question, turnId) {
    if (typeof question !== "string" || !question.trim()) throw new Error("Enter a question.");
    if (source && !isSource(source)) throw new Error("Select the PDF passage again.");
    const attemptId = await this.store.change(snapshot => {
      let chat = snapshot.conversations.find(item => item.id === chatId);
      if (!chat) {
        let savedSource = null;
        if (source) {
          const previous = snapshot.conversations.find(item => item.source?.revision === source.revision && samePath(item.source.relativePath, source.relativePath));
          savedSource = { ...source, resourceId: previous?.source.resourceId ?? randomUUID() };
        }
        chat = { id: chatId, source: savedSource, turns: [] };
        snapshot.conversations.push(chat);
      }
      if (chat.turns.some(turn => turn.id === turnId)) return;
      if (chat.turns.some(turn => turn.attempts.at(-1).status === "Running")) throw new Error("Wait for the running answer or cancel it before sending a follow-up.");
      const attempt = { id: randomUUID(), status: "Running" };
      chat.turns.push({ id: turnId, question: question.trim(), attempts: [attempt] });
      return attempt.id;
    });
    if (attemptId) this.dispatch(chatId, turnId, attemptId);
  }

  async retry(chatId, turnId, previousId) {
    const attemptId = await this.store.change(snapshot => {
      const turn = findTurn(snapshot, chatId, turnId);
      const previous = turn?.attempts.at(-1);
      if (!previous || previous.id !== previousId || !retryable.includes(previous.status)) return;
      const attempt = { id: randomUUID(), status: "Running" };
      turn.attempts.push(attempt);
      return attempt.id;
    });
    if (attemptId) this.dispatch(chatId, turnId, attemptId);
  }

  async settle(chatId, turnId, attemptId, fields) {
    const saved = await this.store.change(snapshot => {
      const current = findTurn(snapshot, chatId, turnId)?.attempts.at(-1);
      if (current?.id !== attemptId || current.status !== "Running") return;
      Object.assign(current, fields);
      return true;
    });
    if (saved && !this.closed) this.changed(chatId);
    return saved;
  }

  async cancel(chatId, turnId, attemptId) {
    if (await this.settle(chatId, turnId, attemptId, { status: "Cancelled" })) {
      this.jobs.get(attemptId)?.controller.abort();
    }
  }

  dispatch(chatId, turnId, attemptId) {
    if (this.closed) return;
    const chat = this.chat(chatId);
    const question = chat.turns.find(turn => turn.id === turnId).question;
    const job = { controller: new AbortController(), partial: "" };
    this.jobs.set(attemptId, job);
    this.changed(chatId);
    job.done = this.run(chatId, turnId, attemptId, job, { question, source: chat.source })
      .catch(this.report).finally(() => this.jobs.delete(attemptId));
  }

  async run(chatId, turnId, attemptId, job, input) {
    const signal = job.controller.signal;
    let fields;
    try {
      for await (const chunk of this.generate(input, { signal, delayMs: this.delayMs() })) {
        if (signal.aborted) return;
        job.partial += chunk;
        this.changed(chatId, true);
      }
      fields = { status: "Completed", answer: { id: randomUUID(), text: job.partial, citesSource: Boolean(input.source) } };
    } catch (error) {
      fields = { status: "Failed", error: error.message };
    }
    if (signal.aborted || this.closed) return;
    const saved = await this.settle(chatId, turnId, attemptId, fields);
    if (saved && fields.status === "Completed" && !this.closed) this.completed(chatId);
  }

  async close() {
    this.closed = true;
    const jobs = [...this.jobs.values()];
    for (const job of jobs) job.controller.abort();
    await Promise.all(jobs.map(job => job.done));
    await this.store.close();
  }
}

module.exports = { Session, simulatedAnswer };
