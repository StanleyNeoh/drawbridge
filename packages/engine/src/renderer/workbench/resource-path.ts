// Child documents live in generated folders beside their parent. Show that
// relationship in navigation while keeping the real path for file operations.
export function resourcePathLabel(path: string) {
  if (!path.includes("_childrens/")) return path;
  return path.split("/").map((part, index, parts) => {
    if (index === parts.length - 1) return part;
    const parent = /^_(.+)_childrens$/.exec(part);
    return parent ? parent[1] + " › " : part + "/";
  }).join("");
}

export function resourceHeading(path: string) {
  return resourcePathLabel(path) === path ? path : path.split("/").at(-1)!;
}
