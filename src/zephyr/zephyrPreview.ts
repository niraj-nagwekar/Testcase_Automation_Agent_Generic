import { config } from "../config/env";
import {
  EXECUTION_PRIORITIES,
  Scenario,
  scenarioContextEntries,
  TestCase,
  testCaseName,
} from "../models/TestCase";
import { buildPreconditions, requiredCategories, scopeApplications } from "../models/Application";
import { getProfile } from "../config/profile";

/** Zephyr Scale limit for the test case name field. */
const MAX_NAME_LENGTH = 255;

export interface ZephyrTestCasePayload {
  projectKey: string;
  name: string;
  priorityName: string;
  precondition: string;
  objective: string;
  labels: string[];
  folderId?: number;
}

export interface ZephyrTestStepsPayload {
  mode: "OVERWRITE";
  items: Array<{ inline: { description: string; testData: string; expectedResult: string } }>;
}

export interface ZephyrPreview {
  story: string;
  projectKey: string;
  /** POST /testcases — one Zephyr test case for the whole story. */
  createTestCase: ZephyrTestCasePayload;
  /** POST /testcases/{key}/teststeps — one step per scenario. */
  createTestSteps: ZephyrTestStepsPayload;
}

/**
 * Explicit objective lines become bullets; older paragraphs are split into sentences.
 */
export function buildBriefObjective(testCase: TestCase): string {
  if (!testCase.objective?.trim()) {
    throw new Error("Test case objective is missing. Regenerate the test case before uploading.");
  }
  const lines = testCase.objective.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const items = lines.length === 1
    ? Array.from(new Intl.Segmenter("en", { granularity: "sentence" }).segment(lines[0]), ({ segment }) => segment)
    : lines;
  return htmlBulletList(items);
}

const htmlText = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function htmlBulletList(items: readonly string[]): string {
  const lines = items.flatMap((item) => item.split(/\r?\n/))
    .map((line) => line.trim().replace(/^[-*\u2022]\s+/, ""))
    .filter(Boolean);
  return `<ul>${lines.map((line) => `<li>${htmlText(line)}</li>`).join("")}</ul>`;
}

/** Body for POST /testcases — the single source of truth also used by the real API call.
 *  The name is the story key and exact Jira title; objective summarizes the whole story.
 *  Objective and preconditions use HTML lists, with one bullet per item. */
export function buildTestCasePayload(testCase: TestCase, projectKey: string, name: string): ZephyrTestCasePayload {
  const payload: ZephyrTestCasePayload = {
    projectKey,
    name: testCaseName(testCase.storyKey, name),
    priorityName: "Normal",
    precondition: htmlBulletList(buildPreconditions(testCase.application, testCase.preconditions)),
    objective: buildBriefObjective(testCase),
    labels: [...new Set(["AI-Generated", testCase.storyKey, ...scopeApplications(testCase.application), ...testCase.scenarios.map((s) => s.category)])],
  };
  if (config.zephyr.folderId) payload.folderId = Number(config.zephyr.folderId);
  return payload;
}

/** Steps carry app and scenario identity for automation traceability. */
function scenarioToStepDescription(scenario: Scenario, index: number): string {
  return `Scenario: ${index + 1} - ${htmlText(scenario.title)}<br>Application: ${htmlText(scenario.application)}<br>ID: ${htmlText(scenario.scenarioId)}<br>${htmlText(scenario.action)}`;
}

/** The TEST DATA column is generated from scenarioContext, one entry per line. */
function scenarioToTestData(scenario: Scenario): string {
  return scenarioContextEntries(scenario.scenarioContext)
    .map(({ label, value }) => `${label}: ${htmlText(value)}`)
    .join("<br>");
}

/** Body for POST /testcases/{key}/teststeps. Each scenario becomes one test step. */
export function buildTestStepsPayload(testCase: TestCase): ZephyrTestStepsPayload {
  return {
    mode: "OVERWRITE",
    items: testCase.scenarios.map((scenario, index) => ({
      inline: {
        description: scenarioToStepDescription(scenario, index),
        testData: scenarioToTestData(scenario),
        expectedResult: htmlText(scenario.expectedResult),
      },
    })),
  };
}

/** Returns a list of problems that would make Zephyr reject this test case. Empty when valid. */
export function validateForZephyr(testCase: TestCase, name: string): string[] {
  const problems: string[] = [];

  if (!name?.trim()) problems.push("test case name is empty");
  else if (testCaseName(testCase.storyKey, name).length > MAX_NAME_LENGTH) {
    problems.push(`test case name including story key exceeds ${MAX_NAME_LENGTH} characters`);
  }
  if (!testCase.objective?.trim()) problems.push("objective is missing; regenerate this test case");
  if (!Array.isArray(testCase.preconditions) ||
      testCase.preconditions.some((line) => typeof line !== "string" || !line.trim())) {
    problems.push("preconditions must be an array of non-empty strings");
  }
  if (!Array.isArray(testCase.scenarios) || testCase.scenarios.length === 0) {
    problems.push("scenarios is empty");
    return problems;
  }
  const missing = requiredCategories(testCase.application).filter(
    (category) => !testCase.scenarios.some((scenario) => scenario.category === category)
  );
  if (missing.length) problems.push(`Missing required categories: ${missing.join(", ")}`);

  for (const scenario of testCase.scenarios) {
    const id = scenario.scenarioId || "(missing scenarioId)";
    if (!scenario.scenarioId?.trim()) problems.push(`${id}: scenarioId is empty`);
    if (!scenario.title?.trim()) problems.push(`${id}: title is empty`);
    if (!scopeApplications(testCase.application).includes(scenario.application)) problems.push(`${id}: invalid application`);
    const categories = [...getProfile().requiredCategories, ...getProfile().optionalCategories];
    if (!categories.includes(scenario.category)) {
      problems.push(`${id}: category "${scenario.category}" is not one of ${categories.join(", ")}`);
    }
    if (!scenario.action?.trim()) problems.push(`${id}: action is empty`);
    if (!EXECUTION_PRIORITIES.includes(scenario.executionPriority)) {
      problems.push(
        `${id}: executionPriority "${scenario.executionPriority}" is not one of ${EXECUTION_PRIORITIES.join(", ")}`
      );
    }
    if (scenario.scenarioContext != null && typeof scenario.scenarioContext !== "object") {
      problems.push(`${id}: scenarioContext is not an object`);
    }
    if (!scenario.expectedResult?.trim()) problems.push(`${id}: expectedResult is empty`);
  }

  return problems;
}

/** The explicitly configured Zephyr project key. */
export function resolveProjectKey(_storyKey: string): string {
  return config.zephyr.projectKey();
}

/** Builds the exact payloads the Zephyr integration sends. The name is the Jira story title. */
export function buildZephyrPreview(testCase: TestCase, name: string): ZephyrPreview {
  const problems = validateForZephyr(testCase, name);
  if (problems.length > 0) {
    throw new Error(`Cannot build Zephyr payloads. Correct generation before synchronization:\n- ${problems.join("\n- ")}`);
  }

  const projectKey = resolveProjectKey(testCase.storyKey);
  return {
    story: testCase.storyKey,
    projectKey,
    createTestCase: buildTestCasePayload(testCase, projectKey, name),
    createTestSteps: buildTestStepsPayload(testCase),
  };
}
