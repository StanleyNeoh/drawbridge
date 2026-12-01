const fs = require("node:fs/promises");
const net = require("node:net");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { isSource } = require("./project.cjs");
const { validateBranches } = require("./branches.cjs");
const { validateOrganization } = require("./conversations.cjs");
const { validReadingItem } = require("./reading.cjs");
const { validPage: validOcrPage } = require("./ocr.cjs");
const { validateRecords } = require("./records.cjs");

const retryable = ["Cancelled", "Failed", "Interrupted"];

// The OS releases the pipe (or Linux abstract socket) if the extension host dies.
// Keeping ownership off disk also lets a closed project be copied to another machine.
async function acquireWriter(root) {
  const windows = process.platform === "win32";
  if (!windows && process.platform !== "linux") throw new Error("This development build supports Windows and local Linux test hosts.");
  const key = createHash("sha256").update(windows ? root.toLowerCase() : root).digest("hex");
  const endpoint = (windows ? "\\\\.\\pipe\\" : "\0") + "drawbridge-" + key;
  const server = net.createServer(socket => socket.destroy());
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(endpoint, resolve);
    });
    return server;
  } catch (error) {
    if (error.code === "EADDRINUSE") return undefined;
    throw error;
  }
}

async function checkEntry(file, directory) {
  try {
    const stat = await fs.lstat(file);
    if (directory ? !stat.isDirectory() : !stat.isFile()) {
      throw new Error("Drawbridge project data must be stored in a regular project directory and file.");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function validAttempt(attempt) {
  if (!attempt || typeof attempt.id !== "string") return false;
  if (attempt.status === "Completed") return typeof attempt.answer?.id === "string" && typeof attempt.answer.text === "string"
    && (attempt.answer.runs === undefined || (Array.isArray(attempt.answer.runs) &&
      attempt.answer.runs.every(run => typeof run?.text === "string" && typeof run.style === "string")));
  return attempt.status === "Running" || retryable.includes(attempt.status);
}

function validate(snapshot) {
  if (snapshot?.version !== 1) throw new Error("Unrecognized Drawbridge project version.");
  const valid = Array.isArray(snapshot.conversations) && snapshot.conversations.every(chat =>
    chat && typeof chat.id === "string" && (chat.source === null || (isSource(chat.source) && typeof chat.source.resourceId === "string"))
    && Array.isArray(chat.turns) && chat.turns.length && chat.turns.every(turn =>
      turn && typeof turn.id === "string" && typeof turn.question === "string"
      && Array.isArray(turn.attempts) && turn.attempts.length && turn.attempts.every(validAttempt)));
  if (!valid) throw new Error("The Drawbridge project record is malformed.");
  validateBranches(snapshot.conversations);
  validateOrganization(snapshot);
  if (snapshot.ocrPages !== undefined && (!Array.isArray(snapshot.ocrPages) || !snapshot.ocrPages.every(validOcrPage))) {
    throw new Error("The Drawbridge OCR records are malformed.");
  }
  if (snapshot.reading !== undefined && (!Array.isArray(snapshot.reading) || !snapshot.reading.every(validReadingItem))) {
    throw new Error("The Drawbridge reading records are malformed.");
  }
  validateRecords(snapshot);
}

class ProjectStore {
  static async open(folder) {
    const root = await fs.realpath(folder);
    const store = new ProjectStore(root, await acquireWriter(root));
    try {
      await store.checkPaths();
      try {
        const saved = JSON.parse(await fs.readFile(store.file, "utf8"));
        validate(saved);
        store.snapshot = saved;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      if (store.writable) await store.change(snapshot => {
        let changed = false;
        for (const chat of snapshot.conversations) {
          for (const turn of chat.turns) {
            const attempt = turn.attempts.at(-1);
            if (attempt.status === "Running") {
              attempt.status = "Interrupted";
              changed = true;
            }
          }
        }
        if (changed) return true;
      });
      return store;
    } catch (error) {
      await store.close();
      throw error;
    }
  }

  constructor(root, owner) {
    this.directory = path.join(root, ".drawbridge");
    this.file = path.join(this.directory, "project.json");
    this.owner = owner;
    this.snapshot = { version: 1, conversations: [] };
    this.tail = Promise.resolve();
    this.closing = false;
  }

  get writable() { return Boolean(this.owner) && !this.closing; }

  async checkPaths() {
    await checkEntry(this.directory, true);
    await checkEntry(this.file, false);
  }

  change(update) {
    if (!this.writable) return Promise.reject(new Error("This window is read-only. Close the writing window and reload this window to edit."));
    const result = this.tail.then(async () => {
      const next = structuredClone(this.snapshot);
      const value = update(next);
      if (value === undefined) return;
      validate(next);
      await this.checkPaths();
      await fs.mkdir(this.directory, { recursive: true });
      const temporary = path.join(this.directory, randomUUID() + ".tmp");
      try {
        await fs.writeFile(temporary, JSON.stringify(next) + "\n", { flag: "wx", flush: true, mode: 0o600 });
        await fs.rename(temporary, this.file);
      } catch (error) {
        if (error.code !== "EEXIST") await fs.rm(temporary, { force: true }).catch(() => {});
        throw error;
      }
      this.snapshot = next;
      return value;
    });
    this.tail = result.catch(() => {});
    return result;
  }

  async close() {
    this.closing = true;
    await this.tail;
    const server = this.owner;
    this.owner = undefined;
    if (server) await new Promise(resolve => server.close(resolve));
  }
}

module.exports = { ProjectStore, retryable };
