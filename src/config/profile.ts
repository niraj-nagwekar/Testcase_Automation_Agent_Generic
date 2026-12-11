import * as fs from "fs";
import * as path from "path";
import { createHash } from "crypto";
import { selectAppNotes } from "../utils/appNotes";

export interface ApplicationProfile {
  id: string;
  components: string[];
  labels: string[];
  preconditions: string[];
}

export interface ProjectProfile {
  jiraBaseUrl: string;
  jiraProjectKey: string;
  zephyrBaseUrl: string;
  zephyrProjectKey: string;
  applications: ApplicationProfile[];
  requiredCategories: string[];
  optionalCategories: string[];
  modules: Array<{ id: string; notesFile: string }>;
}

let loaded: { profile: ProjectProfile; directory: string } | undefined;

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name} must be an object.`);
  return value as Record<string, unknown>;
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim()) {
    throw new Error(`${name} must be a non-empty, trimmed string.`);
  }
  return value;
}

function list(value: unknown, name: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${name} must be an array of strings.`);
  const result = value.map((item, index) => text(item, `${name}[${index}]`));
  if (new Set(result.map((item) => item.toLowerCase())).size !== result.length) {
    throw new Error(`${name} contains duplicate values.`);
  }
  return result;
}

function url(value: unknown, name: string): string {
  const input = text(value, name);
  let parsed: URL;
  try { parsed = new URL(input); } catch { throw new Error(`${name} must be an HTTP(S) URL.`); }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${name} must be an HTTP(S) URL without credentials, query, or fragment.`);
  }
  return parsed.href.replace(/\/+$/, "");
}

function projectKey(value: unknown, name: string): string {
  const key = text(value, name);
  if (!/^[A-Z][A-Z0-9_]+$/.test(key)) throw new Error(`${name} must be an uppercase Jira project key.`);
  return key;
}

function identifier(value: unknown, name: string): string {
  const id = text(value, name);
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(id)) {
    throw new Error(`${name} must start with a lowercase letter and contain only lowercase letters, digits, _ or - (maximum 32).`);
  }
  return id;
}

export function getProfile(): ProjectProfile {
  if (loaded) return loaded.profile;
  const profilePath = process.env.PROJECT_PROFILE?.trim();
  if (!profilePath) throw new Error("Set PROJECT_PROFILE to the path of a private project profile JSON file.");
  const absolutePath = path.resolve(profilePath);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(absolutePath, "utf8")) as unknown;
  } catch (error) {
    throw new Error(`Cannot read project profile ${absolutePath}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const data = object(raw, "Profile");
  if (!Array.isArray(data.applications) || !data.applications.length) {
    throw new Error("Profile applications must be a non-empty array.");
  }
  const applications = data.applications.map((value, index): ApplicationProfile => {
    const app = object(value, `applications[${index}]`);
    return {
      id: identifier(app.id, `applications[${index}].id`),
      components: list(app.components, `applications[${index}].components`),
      labels: list(app.labels, `applications[${index}].labels`),
      preconditions: list(app.preconditions, `applications[${index}].preconditions`),
    };
  });
  if (new Set(applications.map((app) => app.id)).size !== applications.length) throw new Error("Duplicate application IDs in profile.");
  const requiredCategories = list(data.requiredCategories, "requiredCategories");
  const optionalCategories = list(data.optionalCategories, "optionalCategories");
  if (!requiredCategories.length) throw new Error("requiredCategories must not be empty.");
  if ([...requiredCategories, ...optionalCategories].some((category) => category.length > 64 || /[\r\n]/.test(category)) ||
      new Set([...requiredCategories, ...optionalCategories].map((c) => c.toLowerCase())).size !== requiredCategories.length + optionalCategories.length) {
    throw new Error("Categories must be unique, single-line names of at most 64 characters.");
  }
  if (!Array.isArray(data.modules)) throw new Error("modules must be an array.");
  const modules = data.modules.map((value, index) => {
    const module = object(value, `modules[${index}]`);
    return { id: identifier(module.id, `modules[${index}].id`), notesFile: text(module.notesFile, `modules[${index}].notesFile`) };
  });
  if (new Set(modules.map((module) => module.id)).size !== modules.length) throw new Error("Duplicate module IDs in profile.");
  const profile = {
    jiraBaseUrl: url(data.jiraBaseUrl, "jiraBaseUrl"),
    jiraProjectKey: projectKey(data.jiraProjectKey, "jiraProjectKey"),
    zephyrBaseUrl: url(data.zephyrBaseUrl, "zephyrBaseUrl"),
    zephyrProjectKey: projectKey(data.zephyrProjectKey, "zephyrProjectKey"),
    applications, requiredCategories, optionalCategories, modules,
  };
  loaded = { profile, directory: path.dirname(absolutePath) };
  return profile;
}

export function assertProfileForStory(storyKey: string, jiraBaseUrl: string, zephyrBaseUrl: string, zephyrProjectKey: string): void {
  const profile = getProfile();
  if (url(jiraBaseUrl, "JIRA_BASE_URL") !== profile.jiraBaseUrl ||
      url(zephyrBaseUrl, "ZEPHYR_BASE_URL") !== profile.zephyrBaseUrl ||
      zephyrProjectKey !== profile.zephyrProjectKey ||
      storyKey.split("-")[0] !== profile.jiraProjectKey) {
    throw new Error("Story, Jira site, Zephyr site or Zephyr project does not match the selected project profile.");
  }
}

export function profileOutputNamespace(): string {
  const { jiraBaseUrl, jiraProjectKey, zephyrBaseUrl, zephyrProjectKey } = getProfile();
  return createHash("sha256").update(JSON.stringify([jiraBaseUrl, jiraProjectKey, zephyrBaseUrl, zephyrProjectKey])).digest("hex").slice(0, 24);
}

export function profileReviewFingerprint(): string {
  const profile = getProfile();
  const profilePath = process.env.PROJECT_PROFILE?.trim();
  if (!profilePath) throw new Error("Set PROJECT_PROFILE to the path of a private project profile JSON file.");
  return createHash("sha256").update(JSON.stringify([path.resolve(profilePath), profile])).digest("hex").slice(0, 24);
}

export function readModuleNotes(moduleId: string): string {
  const profile = getProfile();
  const module = profile.modules.find((entry) => entry.id === moduleId);
  if (!module || !loaded) throw new Error(`Unknown profile module "${moduleId}".`);
  const file = path.resolve(loaded.directory, module.notesFile);
  try {
    const content = fs.readFileSync(file, "utf8");
    return selectAppNotes(content, moduleId, path.basename(file).toLowerCase() !== "app-notes.md");
  } catch (error) {
    throw new Error(`Cannot read notes for module ${moduleId}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
