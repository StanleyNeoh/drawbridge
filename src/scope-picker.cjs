const { pathExcluded } = require("./policy.cjs");

function pathTree(paths) {
  const children = new Map([["", new Set()]]);
  for (const name of paths) {
    const parts = name.replace(/\/$/, "").split("/");
    let directory = "";
    for (const [i, part] of parts.entries()) {
      const folder = i < parts.length - 1 || name.endsWith("/");
      const path = directory + part + (folder ? "/" : "");
      children.get(directory).add(path);
      if (folder) {
        if (!children.has(path)) children.set(path, new Set());
        directory = path;
      }
    }
  }
  return children;
}

function chooseExcludedPaths(vscode, paths, original, writable) {
  const children = pathTree(paths);
  const excluded = new Set(original);
  const picker = vscode.window.createQuickPick();
  let directory = "", accepted = false;
  picker.canSelectMany = true;
  picker.ignoreFocusOut = true;
  picker.placeholder = writable
    ? "Check exclusions, open folder actions to browse, then press Enter to save"
    : "Browse effective exclusions in this read-only snapshot";
  const openFolder = { iconPath: new vscode.ThemeIcon("folder-opened"), tooltip: "Browse folder" };
  function display() {
    picker.title = "AI search exclusions · " + (directory || "Project root");
    picker.buttons = directory ? [vscode.QuickInputButtons.Back] : [];
    picker.value = "";
    const snapshot = { searchSettings: { excluded: [...excluded] } };
    picker.items = [...children.get(directory)].sort().map(path => ({
      label: path.slice(directory.length), path, buttons: path.endsWith("/") ? [openFolder] : [],
      description: excluded.has(path) ? "Explicit exclusion" : pathExcluded(snapshot, path) ? "Excluded by parent folder" : "Eligible"
    }));
    picker.selectedItems = picker.items.filter(item => excluded.has(item.path));
  }
  function capture() {
    if (!writable) return;
    const checked = new Set(picker.selectedItems.map(item => item.path));
    for (const item of picker.items) {
      if (checked.has(item.path)) excluded.add(item.path);
      else excluded.delete(item.path);
    }
  }
  return new Promise(resolve => {
    picker.onDidTriggerItemButton(({ item }) => {
      if (!item.path.endsWith("/")) return;
      capture();
      directory = item.path;
      display();
    });
    picker.onDidTriggerButton(() => {
      capture();
      directory = directory.replace(/[^/]+\/$/, "");
      display();
    });
    picker.onDidAccept(() => { capture(); accepted = true; picker.hide(); });
    picker.onDidHide(() => { picker.dispose(); resolve(accepted && writable ? excluded : undefined); });
    display();
    picker.show();
  });
}

module.exports = { chooseExcludedPaths };
