import { getProfile } from "../config/profile";
import { Story } from "./Story";

export type Application = string;
export type ApplicationScope = string;

export function scopeApplications(scope: ApplicationScope): Application[] {
  return scope.split(",");
}

export function applicationPreconditions(scope: ApplicationScope): string[] {
  const apps = scopeApplications(scope);
  return [...new Set(getProfile().applications.filter((app) => apps.includes(app.id)).flatMap((app) => app.preconditions))];
}

export function buildPreconditions(scope: ApplicationScope, storySetup: readonly string[]): string[] {
  return [...new Set([...applicationPreconditions(scope), ...storySetup.map((line) => line.trim()).filter(Boolean)])];
}

export function requiredCategories(_scope: ApplicationScope): readonly string[] {
  return getProfile().requiredCategories;
}

export function parseApplication(value: string): ApplicationScope {
  const parts = value.split(",").map((part) => part.trim());
  const known = getProfile().applications.map((app) => app.id);
  if (!parts.length || parts.some((part) => !known.includes(part)) || new Set(parts).size !== parts.length) {
    throw new Error(`Invalid application selection "${value}". Choose comma-separated profile IDs: ${known.join(", ")}.`);
  }
  return known.filter((id) => parts.includes(id)).join(",");
}

export function resolveApplication(story: Story, override?: ApplicationScope): ApplicationScope {
  const apps = getProfile().applications;
  const matches = (values: readonly string[], expected: readonly string[]) =>
    values.some((value) => expected.some((candidate) => candidate.toLowerCase() === value.toLowerCase()));
  const selected = apps.filter((app) => matches(story.components, app.components) || matches(story.labels, app.labels)).map((app) => app.id);
  if (override && selected.length && override !== selected.join(",")) {
    throw new Error(`Explicit application selection ${override} conflicts with configured story scope ${selected.join(",")}.`);
  }
  if (selected.length) return selected.join(",");
  if (override) return override;
  throw new Error(`Cannot resolve application for ${story.storyId}. Check the selected profile or use --app=<profile ID(s)>.`);
}
