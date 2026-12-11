import { ApplicationScope } from "../models/Application";

export function buildNotesReviewHandoff(
  storyKey: string,
  testCaseKey: string,
  app: ApplicationScope,
  profileId: string,
  moduleId?: string
): string {
  const moduleOption = moduleId ? ` --module=${moduleId}` : "";
  const moduleGuidance = moduleId
    ? `Review the selected profile's "${moduleId}" module notes.`
    : "Ask the user to select a relevant module from the active profile before reviewing notes.";
  return [
    "POST-PUBLICATION APP-NOTES REVIEW HANDOFF (Copilot required; no review performed by CLI)",
    `Verified publication: ${testCaseKey}; Jira story: ${storyKey}; application: ${app}; profile fingerprint: ${profileId}.`,
    moduleGuidance,
    `If complete context is unavailable, obtain it with: npm run story-context ${storyKey} -- --app=${app}${moduleOption}`,
    "Confirm the same profile fingerprint and the private notes location before reviewing; do not use the public example.",
    "Review the story and relevant notes for confirmed, reusable knowledge; exclude duplicates, one-story details, assumptions and sensitive data.",
    "Present proposed additions with Jira source and any conflicts for user review. Do not edit notes without explicit approval of the proposed changes.",
  ].join("\n");
}
