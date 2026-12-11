import { Story } from "../models/Story";
import { TestCase } from "../models/TestCase";
import { logger } from "../utils/logger";
import { getZephyrProvider } from "./providerFactory";
import { buildZephyrPreview } from "./zephyrPreview";

export interface ZephyrUploadResult {
  story: string;
  scenarioCount: number;
  testCaseKey: string;
  projectKey: string;
  linkStatus: "linked" | "already-linked";
}

export interface ZephyrSyncOptions {
  targetKey?: string;
  createNew?: boolean;
  folderId?: number;
}

export async function uploadToZephyr(story: Story, testCase: TestCase, options: ZephyrSyncOptions = {}): Promise<ZephyrUploadResult> {
  const { targetKey, createNew, folderId } = options;
  if (createNew && targetKey) throw new Error("Choose create-new or an existing case, not both.");
  if (folderId !== undefined && (!Number.isSafeInteger(folderId) || folderId <= 0)) {
    throw new Error("Folder ID must be a positive integer.");
  }
  if (testCase.storyKey !== story.storyId) throw new Error("Story and generated test case identity do not match.");
  const preview = buildZephyrPreview(testCase, story.summary);
  if (folderId !== undefined) preview.createTestCase.folderId = folderId;
  const provider = getZephyrProvider();
  let folderProjectId: number | undefined;
  if (preview.createTestCase.folderId !== undefined) {
    if (!Number.isSafeInteger(preview.createTestCase.folderId) || preview.createTestCase.folderId <= 0) {
      throw new Error("Configured folder ID must be a positive integer.");
    }
    const folder = await provider.getFolder(preview.createTestCase.folderId);
    const project = await provider.getProject(folder.project.id);
    if (project.key !== preview.projectKey) {
      throw new Error("Requested Zephyr folder belongs to a different project; no writes performed.");
    }
    folderProjectId = project.id;
  }
  const cases = await provider.listTestCases(preview.projectKey);
  const linked = (tc: (typeof cases)[number]) =>
    tc.links.issues.some((issue) => Number(issue.issueId) === Number(story.id));
  const pending = (tc: (typeof cases)[number]) =>
    tc.labels.includes("AI-Generated") && tc.labels.includes(story.storyId) &&
    tc.name.startsWith(`${story.storyId} - `);
  const legacyPending = (tc: (typeof cases)[number]) =>
    tc.labels.includes("AI-Generated") && tc.name.startsWith(`${story.storyId} - `) &&
    tc.links.issues.length === 0;
  const related = cases.filter((tc) => linked(tc) || pending(tc) || legacyPending(tc));
  let existing: (typeof cases)[number] | undefined;
  if (createNew) {
    logger.warn("Explicit create-new requested: existing story cases will not be updated. Reconcile partial writes before retrying this mode.");
  } else if (targetKey) {
    existing = cases.find((tc) => tc.key === targetKey);
    if (!existing || (!linked(existing) && !pending(existing) && !legacyPending(existing))) {
      throw new Error(`Explicit destination ${targetKey} is not a verified case for ${story.storyId} in ${preview.projectKey}.`);
    }
  } else {
    if (related.length > 1) {
      throw new Error(`Multiple Zephyr cases match ${story.storyId}: ${related.map((tc) => tc.key).join(", ")}. Review them and explicitly select --test-case=<KEY>; no writes performed.`);
    }
    existing = related[0];
    if (existing && legacyPending(existing) && !pending(existing)) {
      throw new Error(`Pending legacy case ${existing.key} has no story marker/link. Review it and explicitly select --test-case=${existing.key}; no writes performed.`);
    }
    if (existing && !existing.labels.includes("AI-Generated")) {
      throw new Error(`Linked case ${existing.key} is not marked AI-Generated. Review and explicitly select --test-case=${existing.key} before replacing its content.`);
    }
  }

  let key: string;
  if (existing) {
    key = existing.key;
    if (folderId !== undefined && existing.folder?.id !== folderId) {
      throw new Error(`Existing case ${key} is not in the requested folder; no writes performed.`);
    }
    preview.createTestCase.labels = [...new Set([
      ...preview.createTestCase.labels, ...existing.labels,
    ])];
    await provider.updateTestCase(key, preview.createTestCase);
  } else {
    key = await provider.createTestCase(preview.createTestCase);
    if (typeof key !== "string" || !key.startsWith(`${preview.projectKey}-T`)) {
      throw new Error("Zephyr create returned no valid case key. Reconcile remote state before retrying.");
    }
    if (cases.some((tc) => tc.key === key)) throw new Error("Create returned an existing case key; synchronization stopped.");
  }

  logger.info(`Zephyr destination: ${key}; remote changes may be partial until verification completes.`);
  await provider.createTestSteps(key, preview.createTestSteps);
  const linkStatus = await provider.linkStory(key, story);
  let actual = await provider.getTestCase(key);
  if (actual.labels[0] !== "AI-Generated") {
    // Existing Zephyr associations may preserve insertion order rather than PUT array order.
    const labels = preview.createTestCase.labels;
    try {
      await provider.updateTestCase(key, { ...preview.createTestCase, labels: ["AI-Generated"] });
      await provider.updateTestCase(key, { ...preview.createTestCase, labels });
    } catch (error) {
      logger.error(`Label reordering failed for ${key}; restoring the full label set.`);
      await provider.updateTestCase(key, { ...preview.createTestCase, labels });
      throw error;
    }
    actual = await provider.getTestCase(key);
  }
  for (const field of ["name", "objective", "precondition"] as const) {
    if (actual[field] !== preview.createTestCase[field]) throw new Error(`Zephyr ${key} ${field} verification failed.`);
  }
  if (actual.key !== key || actual.labels[0] !== "AI-Generated" ||
      !preview.createTestCase.labels.every((label) => actual.labels.includes(label))) {
    throw new Error(`Zephyr ${key} identity or label verification failed.`);
  }
  if (!actual.links.issues.some((issue) => Number(issue.issueId) === Number(story.id))) {
    throw new Error(`Zephyr ${key} story-link verification failed.`);
  }
  if (preview.createTestCase.folderId !== undefined && !existing &&
      actual.folder?.id !== preview.createTestCase.folderId) {
    throw new Error(`Zephyr ${key} destination folder verification failed.`);
  }
  if (folderProjectId !== undefined && actual.project?.id !== folderProjectId) {
    throw new Error(`Zephyr ${key} destination project verification failed.`);
  }
  const steps = await provider.getTestSteps(key);
  if (steps.length !== preview.createTestSteps.items.length ||
      steps.some((step, index) => {
        const wanted = preview.createTestSteps.items[index].inline;
        return !step.inline || step.inline.description !== wanted.description ||
          (step.inline.testData ?? "") !== wanted.testData || step.inline.expectedResult !== wanted.expectedResult;
      })) {
    throw new Error(`Zephyr ${key} test-step verification failed.`);
  }
  logger.info(`Verified ${key}: ${steps.length} scenarios, story linked, metadata and labels confirmed.`);
  return { story: story.storyId, scenarioCount: steps.length, testCaseKey: key, projectKey: preview.projectKey, linkStatus };
}
