import { Story } from "../models/Story";
import {
  EXECUTION_PRIORITIES,
  Scenario,
  ScenarioContext,
  TestCase,
  testCaseName,
} from "../models/TestCase";
import { getProfile } from "../config/profile";
import { ApplicationScope, buildPreconditions, requiredCategories, scopeApplications } from "../models/Application";
/** Copilot-generated content could not be parsed or validated. */
export class InvalidAiOutputError extends Error {
  constructor(message: string, readonly rawContent: string) {
    super(message);
    this.name = "InvalidAiOutputError";
  }
}

/** Extracts the JSON object from the response, tolerating markdown fences or surrounding prose. */
function parseJson(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        // fall through to the error below
      }
    }
    throw new InvalidAiOutputError("Response is not valid JSON.", content);
  }
}

type DraftScenario = Omit<Scenario, "scenarioId">;

function normalizeContext(raw: unknown): ScenarioContext {
  const context: ScenarioContext = {};
  if (!raw || typeof raw !== "object") return context;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && value.trim()) context[key] = value.trim();
  }
  return context;
}

function validateScenario(value: unknown, index: number, app: ApplicationScope): DraftScenario | string {
  const label = `scenarios[${index}]`;
  if (!value || typeof value !== "object" || Array.isArray(value)) return `${label} is not an object`;
  const raw = value as Record<string, unknown>;

  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) return `${label} has no title`;

  const categoryText = typeof raw.category === "string" ? raw.category.trim().toLowerCase() : "";
  const category = [...getProfile().requiredCategories, ...getProfile().optionalCategories].find((c) => c.toLowerCase() === categoryText);
  if (!category) return `${label} has an invalid category`;
  const applications = scopeApplications(app);
  const application = applications.find((candidate) => candidate === raw.application) ??
    (applications.length === 1 ? applications[0] : undefined);
  if (!application || !scopeApplications(app).includes(application) ||
      (raw.application !== undefined && raw.application !== application)) {
    return `${label} has an invalid or missing application`;
  }
  if (typeof raw.automatable !== "boolean") return `${label} automatable must be a boolean`;
  const executionPriority = EXECUTION_PRIORITIES.find((priority) => priority === raw.executionPriority);
  if (!executionPriority) {
    return `${label} has an invalid executionPriority`;
  }
  if (raw.scenarioContext && Object.entries(raw.scenarioContext).some(
    ([key, value]) => !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) ||
      ["constructor", "prototype", "__proto__"].includes(key) || typeof value !== "string"
  )) return `${label} scenarioContext must contain safe field names and string values`;
  if (raw.scenarioContext !== undefined &&
      (!raw.scenarioContext || typeof raw.scenarioContext !== "object" || Array.isArray(raw.scenarioContext))) {
    return `${label} scenarioContext must be an object`;
  }

  const scenarioContext = normalizeContext(raw.scenarioContext);

  const action = typeof raw.action === "string" ? raw.action.trim() : "";
  if (!action) return `${label} has no action`;

  const expectedResult = typeof raw.expectedResult === "string" ? raw.expectedResult.trim() : "";
  if (!expectedResult) return `${label} has no expectedResult`;

  const automatable = raw.automatable === true;
  const automationReason = typeof raw.automationReason === "string" ? raw.automationReason.trim() : "";
  if (!automationReason) return `${label} has no automationReason`;

  return {
    application,
    title,
    category,
    scenarioContext,
    action,
    expectedResult,
    executionPriority,
    automatable,
    automationReason,
  };
}

/** Parses and validates the raw AI response into a test case document. Throws InvalidAiOutputError. */
export function parseGeneratedTestCase(content: string, story: Story, application: ApplicationScope): TestCase {
  const value = parseJson(content);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InvalidAiOutputError("Response must be a JSON object.", content);
  }
  const parsed = value as Record<string, unknown>;
  if (parsed.storyKey !== undefined && parsed.storyKey !== story.storyId) {
    throw new InvalidAiOutputError("Generated content belongs to a different Jira story.", content);
  }
  if (parsed.application !== undefined && parsed.application !== application) {
    throw new InvalidAiOutputError("Generated content belongs to a different application scope.", content);
  }
  const list: unknown = parsed?.scenarios;
  if (!Array.isArray(list)) {
    throw new InvalidAiOutputError('Response JSON is missing a "scenarios" array.', content);
  }

  const seen = new Set<string>();
  const valid: DraftScenario[] = [];
  const problems: string[] = [];

  list.forEach((raw, index) => {
    const result = validateScenario(raw, index, application);
    if (typeof result === "string") {
      problems.push(result);
      return;
    }
    const key = `${result.application}:${result.title.toLowerCase()}`;
    if (seen.has(key)) {
      problems.push(`scenarios[${index}] has a duplicate title for the same application`);
      return;
    }
    seen.add(key);
    valid.push(result);
  });

  if (problems.length > 0) {
    throw new InvalidAiOutputError(`Invalid scenarios: ${problems.join("; ")}`, content);
  }
  if (valid.length === 0) {
    throw new InvalidAiOutputError(`No valid scenarios. ${problems.slice(0, 5).join("; ")}`.trim(), content);
  }
  const present = new Set(valid.map((scenario) => scenario.category));
  const missing = requiredCategories(application).filter((category) => !present.has(category));
  if (missing.length) throw new InvalidAiOutputError(`Missing required categories: ${missing.join(", ")}.`, content);
  for (const app of scopeApplications(application)) {
    if (!valid.some((scenario) => scenario.application === app)) {
      throw new InvalidAiOutputError(`No scenarios for ${app}.`, content);
    }
  }

  const objective = typeof parsed.objective === "string" ? parsed.objective.trim() : "";
  if (!objective || objective === story.summary || objective === testCaseName(story.storyId, story.summary)) {
    throw new InvalidAiOutputError("Provide a substantive objective synthesizing the description, requirements and acceptance criteria, not just the story title.", content);
  }
  if (!Array.isArray(parsed.preconditions) ||
      parsed.preconditions.some((p: unknown) => typeof p !== "string" || !p.trim())) {
    throw new InvalidAiOutputError("preconditions must be an array of non-empty setup strings.", content);
  }
  const preconditions = buildPreconditions(application, parsed.preconditions);
  const title = testCaseName(story.storyId, story.summary);

  const testCaseDescription =
    typeof parsed.testCaseDescription === "string" ? parsed.testCaseDescription.trim() : "";

  return {
    storyKey: story.storyId,
    application,
    title,
    objective,
    testCaseDescription,
    preconditions,
    scenarios: valid.map((scenario, index) => ({
      scenarioId: `${story.storyId}-${scenario.application.toUpperCase()}-SC-${String(index + 1).padStart(3, "0")}`,
      ...scenario,
    })),
  };
}

