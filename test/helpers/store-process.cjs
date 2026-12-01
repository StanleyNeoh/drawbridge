const fs = require("node:fs/promises");
const { ProjectStore } = require("../../src/store.cjs");

const [root, phase] = process.argv.slice(2);

process.once("message", async () => {
  try {
    const store = await ProjectStore.open(root);
    if (phase === "race") {
      process.send({ writable: store.writable });
      process.once("message", async () => { await store.close(); process.disconnect(); });
      return;
    }
    const writeFile = fs.writeFile;
    const rename = fs.rename;
    // Pause the production commit at controlled filesystem boundaries. The parent
    // kills this process while a partial or fully flushed staging file exists.
    if (phase === "partial") fs.writeFile = async (file, contents, options) => {
      if (!file.endsWith(".tmp")) return writeFile(file, contents, options);
      await writeFile(file, contents.slice(0, 12), options);
      process.send({ staged: true });
      return new Promise(() => {});
    };
    else fs.rename = async (file, destination) => {
      if (!file.endsWith(".tmp")) return rename(file, destination);
      process.send({ staged: true });
      return new Promise(() => {});
    };
    await store.change(snapshot => {
      snapshot.conversations[0].title = "Uncommitted change";
      return true;
    });
  } catch (error) { process.send({ error: error.message }); }
});
process.send({ ready: true });
