const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { isSource, samePath } = require("./project.cjs");
const { retryable } = require("./store.cjs");
const { answerRuns, branchLineage, historyFor } = require("./branches.cjs");
const { readTitle } = require("./conversations.cjs");

async function* simulatedAnswer({ question, source, selectedAnswer }, { signal, delayMs = 3000, fail = false }) {
  await delay(delayMs / 2, undefined, { signal });
  if (fail) throw new Error("Simulated answer failure.");
  if (selectedAnswer) yield "The selected answer reads “" + selectedAnswer + "”.";
  else yield source ? "The selected passage reads “" + source.quote + "”." : "You asked “" + question + "”.";
  await delay(delayMs / 2, undefined, { signal });
  yield source ? "\n\nThe citation opens this passage on page " + (source.pageIndex + 1) + "." : "\n\nThis conversation started without a PDF passage.";
}

function findTurn(snapshot, chatId, turnId) {
  return snapshot.conversations.find(chat => chat.id === chatId)?.turns.find(turn => turn.id === turnId);
}

function newAttempt(provider, scope = "paragraph", requestAccess = {}) {
  if (provider !== "simulator" && provider !== "deepseek") throw new Error("Unknown answer provider.");
  if (!["selection", "paragraph", "section", "document"].includes(scope)) throw new Error("Unknown evidence scope.");
  const access = { otherPdfs: requestAccess?.otherPdfs === true };
  if (typeof requestAccess?.webQuery === "string" && requestAccess.webQuery.trim()) access.webQuery = requestAccess.webQuery;
  return { id: randomUUID(), status: "Running", startedAt: Date.now(), provider, scope, requestAccess: access };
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

  async submit(chatId, source, question, turnId, provider = "simulator", parent = null, scope = "paragraph", requestAccess) {
    if (typeof question !== "string" || !question.trim()) throw new Error("Enter a question.");
    if (source && !isSource(source)) throw new Error("Select the PDF passage again.");
    const attempt = newAttempt(provider, scope, requestAccess);
    const accepted = await this.store.change(snapshot => {
      let chat = snapshot.conversations.find(item => item.id === chatId);
      if (!chat) {
        let savedSource = null;
        if (source && !parent) {
          const previous = snapshot.conversations.find(item => item.source?.revision === source.revision && samePath(item.source.relativePath, source.relativePath));
          savedSource = { ...source, resourceId: previous?.source.resourceId ?? randomUUID() };
        }
        chat = { id: chatId, source: savedSource, turns: [] };
        if (parent) Object.assign(chat, branchLineage(snapshot.conversations, parent));
        snapshot.conversations.push(chat);
      }
      if (chat.turns.some(turn => turn.id === turnId)) return;
      if (chat.turns.some(turn => turn.attempts.at(-1).status === "Running")) throw new Error("Wait for the running answer or cancel it before sending a follow-up.");
      chat.turns.push({ id: turnId, question: question.trim(), attempts: [attempt] });
      return true;
    });
    if (accepted) {
      this.dispatch(chatId, turnId, attempt);
      if (parent) this.changed(parent.chatId);
    }
  }

  async retry(chatId, turnId, previousId, provider = "simulator", scope, requestAccess) {
    const attempt = await this.store.change(snapshot => {
      const turn = findTurn(snapshot, chatId, turnId);
      const previous = turn?.attempts.at(-1);
      if (!previous || previous.id !== previousId || !retryable.includes(previous.status)) return;
      const attempt = newAttempt(provider, scope ?? previous.scope, requestAccess);
      turn.attempts.push(attempt);
      return attempt;
    });
    if (attempt) this.dispatch(chatId, turnId, attempt);
  }

  async settle(chatId, turnId, attemptId, fields, suggestedTitle) {
    const saved = await this.store.change(snapshot => {
      const current = findTurn(snapshot, chatId, turnId)?.attempts.at(-1);
      if (current?.id !== attemptId || current.status !== "Running") return;
      Object.assign(current, fields);
      if (suggestedTitle && fields.status === "Completed") {
        const chat = snapshot.conversations.find(chat => chat.id === chatId);
        if (!chat.title && !chat.titleOrigin) { chat.title = suggestedTitle; chat.titleOrigin = "generated"; }
      }
      return true;
    });
    if (saved && !this.closed) this.changed(chatId);
    return saved;
  }

  async cancel(chatId, turnId, attemptId) {
    const job = this.jobs.get(attemptId);
    if (await this.settle(chatId, turnId, attemptId, { status: "Cancelled", ...job?.details })) job?.controller.abort();
  }

  dispatch(chatId, turnId, attempt) {
    if (this.closed) return;
    const chat = this.chat(chatId);
    const turnIndex = chat.turns.findIndex(turn => turn.id === turnId);
    const input = { question: chat.turns[turnIndex].question, source: chat.source };
    if (!chat.parent && turnIndex === 0 && !chat.title && attempt.provider === "deepseek") input.requestTitle = true;
    if (chat.parent) input.selectedAnswer = chat.parent.quote;
    if (chat.parent || attempt.provider === "deepseek") input.history = historyFor(this.conversations, chat, turnIndex, attempt.provider);
    const job = { controller: new AbortController(), partial: "", details: {} };
    this.jobs.set(attempt.id, job);
    this.changed(chatId);
    job.done = this.run(chatId, turnId, attempt, job, input)
      .catch(this.report).finally(() => this.jobs.delete(attempt.id));
  }

  async run(chatId, turnId, attempt, job, input) {
    const signal = job.controller.signal;
    let fields;
    const details = job.details;
    let suggestedTitle;
    const recordDetails = data => {
      for (const name of ["usage", "evidence", "provenance"]) {
        if (data[name] !== undefined) details[name] = data[name];
      }
    };
    try {
      const options = { signal, delayMs: this.delayMs(), provider: attempt.provider, scope: attempt.scope,
        chatId, turnId, requestAccess: attempt.requestAccess, recordDetails };
      const chunks = this.generate(input, options);
      for await (const chunk of input.requestTitle ? readTitle(chunks, title => { suggestedTitle = title; }) : chunks) {
        if (signal.aborted) return;
        job.partial += chunk;
        this.changed(chatId, true);
      }
      const citesSource = attempt.provider === "simulator" && Boolean(input.source);
      const answer = { id: randomUUID(), text: job.partial, citesSource };
      const runs = answerRuns(job.partial);
      if (runs.length !== 1 || runs[0].style || runs[0].text !== job.partial) answer.runs = runs;
      fields = { status: "Completed", unread: true, answer, ...details };
    } catch (error) {
      fields = { status: "Failed", error: error.message, ...details };
    }
    if (signal.aborted || this.closed) return;
    const saved = await this.settle(chatId, turnId, attempt.id, fields, suggestedTitle);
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
