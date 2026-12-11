export type TestCategory = string;

/** Categories every generated test case is expected to cover. */
export const EXECUTION_PRIORITIES = ["P1", "P2", "P3", "P4"] as const;

/**
 * P1: Critical user journeys.
 * P2: Core functionality.
 * P3: Regression coverage.
 * P4: Extended or exploratory coverage.
 */
export type ExecutionPriority = (typeof EXECUTION_PRIORITIES)[number];

/** Scenario-level preconditions. Scenario-specific setup lives here, never in the global preconditions. */
export type ScenarioContext = Record<string, string>;

/** The defined context fields in stable order, as label/value pairs. */
export function scenarioContextEntries(context: ScenarioContext): Array<{ label: string; value: string }> {
  return Object.entries(context).filter(([, value]) => value.trim())
    .map(([key, value]) => ({ label: key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (letter) => letter.toUpperCase()), value: value.trim() }));
}

export interface Scenario {
  scenarioId: string;
  application: import("./Application").Application;
  category: TestCategory;
  title: string;
  /** Scenario-level preconditions, e.g. { device: "Appearance Dark", connectivity: "Offline" }. */
  scenarioContext: ScenarioContext;
  /** Concise description of what the tester does. Detailed only for critical workflows. */
  action: string;
  expectedResult: string;
  executionPriority: ExecutionPriority;
  automatable: boolean;
  automationReason: string;
}

/** One test case per story. Preconditions hold only setup shared by all scenarios. */
export interface TestCase {
  storyKey: string;
  application: import("./Application").ApplicationScope;
  title: string;
  /** Brief synthesis of the story description, requirements and acceptance criteria. */
  objective: string;
  /** Zephyr-friendly description: Objective, Scope, Requirements Covered, Business Rules, Risks, Out of Scope. */
  testCaseDescription: string;
  preconditions: string[];
  scenarios: Scenario[];
}

export function testCaseName(storyKey: string, storyTitle: string): string {
  return `${storyKey} - ${storyTitle}`;
}

export interface AutomationCandidate {
  story: string;
  applications: import("./Application").Application[];
  zephyrTestCase: string;
  projectKey: string;
  title: string;
  objective: string;
  preconditions: string[];
  candidates: Scenario[];
}

