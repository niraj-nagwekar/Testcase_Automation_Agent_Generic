export function selectAppNotes(content: string, moduleId: string, allowPlain: boolean): string {
  const sections = new Map<string, string[]>();
  let current: string | undefined;
  let fence: string | undefined;
  for (const line of content.split(/\r?\n/)) {
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = undefined;
    } else if (!fence) {
      const heading = line.match(/^##\s+(.+?)\s*$/);
      if (heading) {
        const label = heading[1];
        const module = label.match(/^Module:\s*([a-z][a-z0-9_-]*)$/);
        current = label === "Shared" ? "shared" : module ? `module:${module[1]}` : undefined;
        if (current) {
          if (sections.has(current)) throw new Error(`Duplicate APP-NOTES section: ${label}.`);
          sections.set(current, []);
        }
        continue;
      }
    }
    if (current) sections.get(current)!.push(line);
  }
  if (sections.size === 0 && allowPlain) {
    if (!content.trim()) throw new Error("Selected module notes are empty.");
    return content.trim();
  }
  if (!sections.has("shared")) throw new Error("APP-NOTES.md must include a '## Shared' section.");
  const section = sections.get(`module:${moduleId}`);
  if (!section) throw new Error(`No APP-NOTES section for module "${moduleId}".`);
  return `## Shared\n${sections.get("shared")!.join("\n").trim()}\n\n## Module: ${moduleId}\n${section.join("\n").trim()}`;
}
