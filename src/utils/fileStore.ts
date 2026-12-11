import * as fs from "fs";
import * as path from "path";
import { config } from "../config/env";
import { profileOutputNamespace } from "../config/profile";

export function storyOutputDir(storyKey: string): string {
  const dir = path.join(config.outputDir, profileOutputNamespace(), storyKey);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function writeJson(storyKey: string, fileName: string, data: unknown): string {
  const filePath = path.join(storyOutputDir(storyKey), fileName);
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  const fd = fs.openSync(temporaryPath, "wx", 0o600);
  let open = true;
  try {
    fs.writeFileSync(fd, JSON.stringify(data, null, 2), "utf-8");
    fs.closeSync(fd);
    open = false;
    fs.renameSync(temporaryPath, filePath);
  } finally {
    if (open) fs.closeSync(fd);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
  }
  return filePath;
}

export function writeText(storyKey: string, fileName: string, content: string): string {
  const filePath = path.join(storyOutputDir(storyKey), fileName);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf-8");
  return filePath;
}

export const OUTPUT_FILES = {
  story: "story.json",
  comments: "comments.json",
  attachments: "attachments.json",
  storyContext: "story-context.md",
  generatedInput: "generated-case-input.json",
  testCases: "test-cases.json",
  candidates: "automation-candidates.json",
} as const;

