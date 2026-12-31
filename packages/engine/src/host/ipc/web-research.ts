import type { ForestOperations } from "./forest-router";
import type { ForestSessionOwner } from "../services/forest-session";

export function registerWebResearchHandlers({ bound, session }: Pick<ForestOperations, "bound"> & { session: Pick<ForestSessionOwner, "assertCurrent"> }) {
  bound("run-web-research", (current, ...args) => current.webResearchJobs.run(...args));
  bound("cancel-web-research", (current, id) => current.webResearchJobs.cancel(id));
  bound("web-research-history", current => current.webResearchRecords.list());
  bound("web-research-record", (current, id) => current.webResearchRecords.read(id));
  bound("open-web-research-source", async (current, id, url) => {
    const source = await current.webResearchRecords.source(id, url);
    session.assertCurrent(current);
    await import("../../platform/external").then(({ openExternal }) => openExternal(source));
  });
}
