const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

class Store {
  constructor(projectPath) {
    this.directory = path.join(projectPath, ".drawbridge-spike");
    this.file = path.join(this.directory, "conversations.json");
    this.records = [];
    this.tail = Promise.resolve();
  }

  async load() {
    try {
      const saved = JSON.parse(await fs.readFile(this.file, "utf8"));
      if (saved.version !== 1 || !Array.isArray(saved.records)) {
        throw new Error("Unrecognized Drawbridge spike state");
      }
      this.records = saved.records;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (this.records.some(record => record.status === "pending")) {
      await this.change(records => {
        for (const record of records) {
          if (record.status === "pending") record.status = "interrupted";
        }
      });
    }
  }

  change(update) {
    const result = this.tail.then(async () => {
      const records = structuredClone(this.records);
      const value = update(records);
      await fs.mkdir(this.directory, { recursive: true });
      const temporary = path.join(this.directory, randomUUID() + ".tmp");
      try {
        await fs.writeFile(temporary, JSON.stringify({ version: 1, records }, null, 2), { flag: "wx", flush: true });
        await fs.rename(temporary, this.file);
      } catch (error) {
        await fs.rm(temporary, { force: true }).catch(() => {});
        throw error;
      }
      this.records = records;
      return value;
    });
    this.tail = result.catch(() => {});
    return result;
  }
}

function beginAttempt(record) {
  if (record.status && record.status !== "interrupted") return;
  record.attempt = randomUUID();
  record.status = "pending";
  return record.attempt;
}

function settleAttempt(record, attempt, status, answer) {
  if (record.status !== "pending" || record.attempt !== attempt) return false;
  record.status = status;
  if (answer) record.answer = answer;
  return true;
}

module.exports = { Store, beginAttempt, settleAttempt };
