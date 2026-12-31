import { parseUuid } from "../shared/forest-contracts";
import { webResearchRequest, type WebResearchHit, type WebResearchRecord, type WebResearchRequest } from "../shared/web-research";
import type { WebResearchRecords } from "../store/web-research-records";
import { JobGroup, type Job, type JobLifecycle } from "./job-group";

interface WebResearchProvider {
  search(revision: unknown, value: unknown, signal: AbortSignal): Promise<WebResearchHit[]>;
  fetch(revision: unknown, value: unknown, signal: AbortSignal): Promise<{ title: string; markdown: string }>;
}

type ResearchRecords = Pick<WebResearchRecords, "has" | "read" | "save">;

class WebResearchJob implements Job<WebResearchRecord> {
  constructor(readonly id: string, private readonly command: WebResearchRequest,
    private readonly credentialRevision: unknown, private readonly revision: () => number,
    private readonly records: ResearchRecords, private readonly provider: WebResearchProvider) {}

  async execute(signal: AbortSignal): Promise<WebResearchRecord> {
    const { credentialRevision: revision, id, command } = this;
    const check = () => {
      signal.throwIfAborted();
      if (revision !== this.revision()) throw new Error("The DeepSeek credential changed. Try again with the current account.");
    };
    check();
    if (await this.records.has(id)) throw new Error("This web research request has already completed.");
    let result;
    if (command.kind === "search") {
      check();
      const hits = await this.provider.search(revision, { query: command.query, count: command.count }, signal);
      result = { kind: "search" as const, query: command.query, hits };
    } else {
      let search;
      if (command.searchId) {
        const origin = await this.records.read(command.searchId);
        if (origin.kind !== "search" || !origin.hits.some(hit => hit.url === command.url)) throw new Error("The URL was not in the selected search.");
        search = { id: origin.id, query: origin.query };
      }
      check();
      const page = await this.provider.fetch(revision, { url: command.url }, signal);
      result = { kind: "fetch" as const, url: command.url, ...page, ...(search && { search }) };
    }
    check();
    const record = { version: 1 as const, id, completedAt: new Date().toISOString(), ...result };
    await this.records.save(record, async () => check());
    return record;
  }
}

export class WebResearchJobs implements JobLifecycle {
  private readonly jobs = new JobGroup();

  constructor(private readonly records: ResearchRecords,
    private readonly provider: WebResearchProvider, private readonly revision: () => number) {}

  get activeCount() { return this.jobs.activeCount; }

  cancel(id: unknown) {
    return this.jobs.cancel(parseUuid(id), new Error("Web research canceled."));
  }

  cancelAll() {
    return this.jobs.cancelAll(new Error("Web research canceled."));
  }

  async run(revision: unknown, value: unknown, input: unknown): Promise<WebResearchRecord> {
    const id = parseUuid(value);
    const request = webResearchRequest.safeParse(input);
    if (!request.success) throw new Error("Enter a valid query or HTTP or HTTPS URL.");
    if (this.jobs.has(id)) throw new Error("This web research request is already running.");
    return this.jobs.start(new WebResearchJob(id, request.data, revision, this.revision, this.records, this.provider));
  }
}
