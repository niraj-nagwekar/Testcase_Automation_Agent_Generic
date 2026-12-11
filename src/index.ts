import * as path from "path";
import axios from "axios";
import { parseGeneratedTestCase } from "./ai/testCaseParser";
import { buildFallbackDescription } from "./ai/descriptionBuilder";
import { buildUserPrompt, systemPrompt } from "./ai/promptBuilder";
import { config } from "./config/env";
import { assertProfileForStory, getProfile, profileReviewFingerprint, readModuleNotes } from "./config/profile";
import { fetchStoryBundle } from "./jira/getStory";
import { buildStoryContext } from "./jira/storyContext";
import { parseApplication, resolveApplication, scopeApplications } from "./models/Application";
import { AutomationCandidate } from "./models/TestCase";
import { uploadToZephyr } from "./zephyr/createTestCase";
import { zephyrDiagnose } from "./zephyr/diagnostics";
import { getZephyrProvider } from "./zephyr/providerFactory";
import { buildZephyrPreview, resolveProjectKey } from "./zephyr/zephyrPreview";
import { OUTPUT_FILES, writeJson, writeText } from "./utils/fileStore";
import { logger } from "./utils/logger";
import { withSyncLock } from "./utils/syncLock";
import { buildNotesReviewHandoff } from "./ai/notesReview";

function validateStoryKey(storyKey: string): string {
  const key = storyKey.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) throw new Error(`Invalid story key "${key}".`);
  return key;
}

async function readGeneratedInput(): Promise<string> {
  if (process.stdin.isTTY) {
    throw new Error("Provide Copilot-generated test case JSON on standard input (stdin). Use npm run story-context <KEY> to prepare generation context.");
  }
  process.stdin.setEncoding("utf8");
  let content = "";
  for await (const chunk of process.stdin) {
    if (typeof chunk !== "string") throw new Error("Expected UTF-8 JSON on standard input.");
    content += chunk;
  }
  if (!content.trim()) {
    throw new Error("No generated JSON received on stdin. Generate the case in Copilot first; no saved content is reused.");
  }
  return content;
}

async function prepareStory(storyKey: string, flags: string[]): Promise<void> {
  const key = validateStoryKey(storyKey);
  const appFlags = flags.filter((flag) => flag.startsWith("--app="));
  const moduleFlags = flags.filter((flag) => flag.startsWith("--module="));
  if (appFlags.length > 1 || moduleFlags.length > 1 ||
      flags.some((flag) => !flag.startsWith("--app=") && !flag.startsWith("--module="))) {
    throw new Error("story-context accepts --app=<profile IDs> and --module=<module ID>.");
  }
  const override = appFlags[0] ? parseApplication(appFlags[0].slice("--app=".length)) : undefined;
  const notes = moduleFlags[0] ? readModuleNotes(moduleFlags[0].slice("--module=".length)) : undefined;
  const provider = getZephyrProvider();
  assertProfileForStory(key, config.jira.baseUrl(), provider.baseUrl, config.zephyr.projectKey());
  const bundle = await fetchStoryBundle(key);
  const app = resolveApplication(bundle.story, override);
  logger.info(`Selected profile fingerprint: ${profileReviewFingerprint()}`);
  console.log(systemPrompt(app));
  console.log(buildUserPrompt(buildStoryContext(bundle), app, notes));
  logger.info("Copilot generation context prepared; no model API calls, Zephyr requests or output files.");
}

async function syncStory(storyKey: string, flags: string[]): Promise<void> {
  storyKey = validateStoryKey(storyKey);
  const appFlags = flags.filter((flag) => flag.startsWith("--app="));
  const targetFlags = flags.filter((flag) => flag.startsWith("--test-case="));
  const folderFlags = flags.filter((flag) => flag.startsWith("--folder-id="));
  const moduleFlags = flags.filter((flag) => flag.startsWith("--module="));
  if (appFlags.length > 1 || targetFlags.length > 1 || folderFlags.length > 1 || moduleFlags.length > 1 ||
      flags.some((flag) => flag !== "--dry-run" && flag !== "--debug" && flag !== "--create-new" &&
        !flag.startsWith("--app=") && !flag.startsWith("--test-case=") && !flag.startsWith("--folder-id=") &&
        !flag.startsWith("--module="))) {
    throw new Error("Invalid sync options. Use --dry-run, --debug, --app=<profile IDs>, --create-new, --test-case=<KEY>, --folder-id=<ID>, --module=<ID>.");
  }
  const override = appFlags[0] ? parseApplication(appFlags[0].slice("--app=".length)) : undefined;
  const moduleId = moduleFlags[0]?.slice("--module=".length);
  if (moduleId !== undefined) readModuleNotes(moduleId);
  const target = targetFlags[0]?.slice("--test-case=".length);
  const createNew = flags.includes("--create-new");
  if (createNew && target !== undefined) throw new Error("Choose --create-new or --test-case, not both.");
  const folderId = folderFlags[0] ? Number(folderFlags[0].slice("--folder-id=".length)) : undefined;
  if (folderId !== undefined && (!Number.isSafeInteger(folderId) || folderId <= 0)) {
    throw new Error("Folder ID must be a positive integer.");
  }
  const projectKey = resolveProjectKey(storyKey);
  const provider = getZephyrProvider();
  assertProfileForStory(storyKey, config.jira.baseUrl(), provider.baseUrl, projectKey);
  if (target !== undefined && !new RegExp(`^${projectKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-T\\d+$`).test(target)) {
    throw new Error("Explicit Zephyr key must belong to the configured project.");
  }
  config.jira.baseUrl();
  config.jira.email();
  config.jira.apiToken();
  const dryRun = flags.includes("--dry-run");
  if (!dryRun) config.zephyr.apiToken();
  const generatedInput = await readGeneratedInput();
  await withSyncLock(`${provider.baseUrl}:${projectKey}:${storyKey}`, async () => {
    const bundle = await fetchStoryBundle(storyKey);
    const app = resolveApplication(bundle.story, override);
    logger.info(`Syncing ${storyKey}; application scope: ${app}.`);
    const debugScope = flags.includes("--debug") ? path.join(storyKey, "debug") : undefined;
    if (debugScope) {
      writeJson(debugScope, OUTPUT_FILES.story, bundle.story);
      writeJson(debugScope, OUTPUT_FILES.comments, bundle.comments);
      writeJson(debugScope, OUTPUT_FILES.attachments, bundle.attachments);
      writeText(debugScope, OUTPUT_FILES.storyContext, buildStoryContext(bundle));
    }
    if (debugScope) writeText(debugScope, OUTPUT_FILES.generatedInput, generatedInput);
    const testCase = parseGeneratedTestCase(generatedInput, bundle.story, app);
    if (!testCase.testCaseDescription) {
      logger.warn("Generated content omitted testCaseDescription; using the deterministic supplementary description.");
      testCase.testCaseDescription = buildFallbackDescription(bundle.story, bundle.comments, bundle.attachments, testCase.objective);
    }
    if (debugScope) writeJson(debugScope, OUTPUT_FILES.testCases, testCase);
    if (dryRun) {
      const preview = buildZephyrPreview(testCase, bundle.story.summary);
      if (folderId !== undefined) preview.createTestCase.folderId = folderId;
      console.log(JSON.stringify(preview, null, 2));
      logger.info("Dry run complete: no Zephyr API calls or candidate file writes.");
      return;
    }
    const result = await uploadToZephyr(bundle.story, testCase, { targetKey: target, createNew, folderId });
    const candidates: AutomationCandidate = {
      story: storyKey,
      applications: scopeApplications(app),
      zephyrTestCase: result.testCaseKey,
      projectKey: result.projectKey,
      title: testCase.title,
      objective: testCase.objective,
      preconditions: testCase.preconditions,
      candidates: testCase.scenarios.filter((scenario) => scenario.automatable === true),
    };
    const candidatePath = writeJson(storyKey, OUTPUT_FILES.candidates, candidates);
    logger.info(`Complete: ${result.testCaseKey}, ${result.scenarioCount} scenarios, ${candidates.candidates.length} candidates in ${candidatePath}.`);
    console.log(buildNotesReviewHandoff(storyKey, result.testCaseKey, app, profileReviewFingerprint(), moduleId));
  });
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "zephyr-diagnose") {
    if (args.length) throw new Error("zephyr-diagnose takes no arguments.");
    const profile = getProfile();
    assertProfileForStory(`${profile.jiraProjectKey}-0`, config.jira.baseUrl(), getZephyrProvider().baseUrl, config.zephyr.projectKey());
    await zephyrDiagnose();
  } else if (command === "sync-story" || command === "run" || command === "story-context") {
    const positional = args.filter((arg) => !arg.startsWith("--"));
    if (positional.length !== 1) throw new Error("Provide one story key. story-context prepares Copilot context; sync-story publishes generated JSON from stdin.");
    if (command === "run") logger.warn("run is a compatibility alias for sync-story; provide Copilot-generated JSON on stdin.");
    const flags = args.filter((arg) => arg.startsWith("--"));
    if (command === "story-context") await prepareStory(positional[0], flags);
    else await syncStory(positional[0], flags);
  } else {
    throw new Error("Usage: npm run story-context <KEY>, npm run sync-story <KEY> (JSON on stdin), npm run zephyr-diagnose.");
  }
}

main().catch((error: unknown) => {
  if (axios.isAxiosError(error)) {
    logger.error(`API request failed: HTTP ${error.response?.status ?? "unreachable"} (${error.code ?? "request failure"}). Remote changes may be partial; reconcile before retrying. No automatic stale-case fallback.`);
  } else {
    logger.error(error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
