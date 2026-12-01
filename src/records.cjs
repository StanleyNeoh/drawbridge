const { isPdfPath, isSource } = require("./project.cjs");
const { modes, validScopePath } = require("./policy.cjs");
const { webUrl } = require("./web-search.cjs");

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const id = value => typeof value === "string" && Boolean(value.trim());
const optional = (value, check) => value === undefined || check(value);
const arrayOf = (value, check) => Array.isArray(value) && value.every(check);
const distinct = items => new Set(items).size === items.length;
const bool = value => typeof value === "boolean";

function validSettings(settings, tree) {
  if (settings === undefined) return true;
  return object(settings) && optional(settings.web, value => modes.web.includes(value))
    && optional(settings.otherPdfs, value => modes.otherPdfs.includes(value))
    && (tree ? optional(settings.carried, bool) && settings.excluded === undefined
      : settings.carried === undefined && optional(settings.excluded, list => arrayOf(list, validScopePath) && distinct(list)));
}

function validEvidence(item) {
  if (!object(item) || !id(item.id)) return false;
  if (item.kind === "web") return /^W\d+$/.test(item.id) && webUrl(item.url);
  return item.kind === "pdf" && /^E\d+$/.test(item.id) && isSource(item) && bool(item.other)
    && (item.lineStart === undefined && item.lineEnd === undefined ||
      Number.isSafeInteger(item.lineStart) && item.lineStart >= 1 && Number.isSafeInteger(item.lineEnd) && item.lineEnd >= item.lineStart);
}

function validReport(report) {
  if (!object(report) || !optional(report.limitedResources, bool) || !optional(report.unavailable, bool)) return false;
  if (report.limitedResources === true) return report.relativePath === undefined;
  if (!isPdfPath(report.relativePath) || !optional(report.other, bool) || !optional(report.sectionFallback, bool)) return false;
  if (report.unavailable === true) return true;
  return report.version === 1 && typeof report.revision === "string" && /^[a-f0-9]{64}$/.test(report.revision)
    && [report.examined, report.skipped, report.gaps].every(list => arrayOf(list, count)) && bool(report.limited);
}

function validDetails(attempt) {
  const evidence = attempt.evidence ?? [];
  if (!optional(attempt.evidence, items => arrayOf(items, validEvidence) && distinct(items.map(item => item.id)))) return false;
  const extended = evidence.some(item => item.kind === "web" || item.other);
  const provenance = attempt.provenance;
  if (provenance !== undefined && (!object(provenance)
    || !["extendedContext", "reports", "searches", "citations"].some(key => Object.hasOwn(provenance, key))
    || !optional(provenance.extendedContext, bool) || !optional(provenance.reports, rows => arrayOf(rows, validReport))
    || !optional(provenance.searches, queries => arrayOf(queries, id))
    || !optional(provenance.citations, refs => arrayOf(refs, ref => evidence.some(item => item.id === ref))))) return false;
  if (extended && provenance?.extendedContext !== true) return false;
  const access = attempt.requestAccess;
  if (access !== undefined && (!object(access) || !optional(access.otherPdfs, bool) ||
    !optional(access.webQuery, value => typeof value === "string"))) return false;
  return optional(attempt.usage, value => object(value) && count(value.inputTokens) && count(value.outputTokens))
    && optional(attempt.startedAt, count)
    && optional(attempt.provider, value => ["simulator", "deepseek"].includes(value))
    && optional(attempt.scope, value => ["selection", "paragraph", "section", "document"].includes(value))
    && optional(attempt.unread, bool) && optional(attempt.error, value => typeof value === "string");
}

function validateRecords(snapshot) {
  if (!validSettings(snapshot.searchSettings, false)) throw new Error("Invalid project search settings.");
  const attempts = new Set(), answers = new Set(), chats = new Set();
  for (const chat of snapshot.conversations) {
    if (!id(chat.id) || chats.has(chat.id)) throw new Error("Conversation IDs must be unique.");
    if (chat.source && !id(chat.source.resourceId)) throw new Error("Invalid PDF resource ID.");
    chats.add(chat.id);
    if (!validSettings(chat.searchSettings, true) || (chat.parent && chat.searchSettings !== undefined)) {
      throw new Error("Invalid tree search settings.");
    }
    if (!optional(chat.titleOrigin, value => ["manual", "generated"].includes(value))) throw new Error("Invalid title origin.");
    if (!distinct(chat.turns.map(turn => turn.id))) throw new Error("Question IDs must be unique in a conversation.");
    for (const turn of chat.turns) {
      if (!id(turn.id) || !optional(turn.otherPdfChoice, value => value === "once" || value === "deny")) throw new Error("Invalid question record.");
      for (const [i, attempt] of turn.attempts.entries()) {
        if (!id(attempt.id) || attempts.has(attempt.id) || !validDetails(attempt)) throw new Error("Invalid answer attempt record.");
        attempts.add(attempt.id);
        if (attempt.status === "Running" && i + 1 !== turn.attempts.length) throw new Error("Only the latest attempt may be running.");
        if (attempt.answer !== undefined) {
          if (attempt.status !== "Completed" || !id(attempt.answer.id) || answers.has(attempt.answer.id) ||
            !optional(attempt.answer.citesSource, bool)) throw new Error("Invalid saved answer version.");
          answers.add(attempt.answer.id);
        }
      }
    }
  }
  const reading = snapshot.reading ?? [];
  if (!distinct(reading.map(item => item.id))) throw new Error("Reading record IDs must be unique.");
  const pages = snapshot.ocrPages ?? [];
  if (!distinct(pages.map(page => page.id)) || !distinct(pages.map(page => page.revision + "/" + page.pageIndex))) {
    throw new Error("Duplicate saved OCR revision or page.");
  }
}

module.exports = { validateRecords };
