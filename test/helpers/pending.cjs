const { ProjectStore } = require("../../src/store.cjs");
const { Session } = require("../../src/session.cjs");

(async () => {
  const store = await ProjectStore.open(process.argv[2]);
  const session = new Session(store, { delayMs: () => 60000 });
  const source = { relativePath: "River.pdf", revision: "a".repeat(64), pageIndex: 0,
    start: 0, end: 5, quote: "cross", prefix: "", suffix: " here" };
  await session.submit("root", source, "When?", "q");
  process.send(session.chat("root").turns[0].attempts[0].id);
})().catch(error => { console.error(error); process.exit(1); });
