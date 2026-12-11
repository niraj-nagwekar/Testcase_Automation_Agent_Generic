import { Story } from "../models/Story";
import { ZephyrTestCasePayload, ZephyrTestStepsPayload } from "./zephyrPreview";

export type ZephyrProviderName = "scale" | "essential";

export type LinkStatus = "linked" | "already-linked";

export interface ConnectivityResult {
  ok: boolean;
  detail: string;
}

export interface ZephyrCase extends Record<string, unknown> {
  key: string;
  name: string;
  objective: string;
  precondition: string;
  labels: string[];
  links: { issues: Array<{ issueId: number }> };
  folder?: { id: number };
  project?: { id: number };
}

export interface ZephyrFolder {
  id: number;
  folderType: string;
  project: { id: number };
}

export interface ZephyrStep {
  inline: { description: string; testData: string; expectedResult: string };
}

/** Upload-layer abstraction. Everything above this interface is provider-agnostic. */
export interface IZephyrProvider {
  readonly name: ZephyrProviderName;
  readonly baseUrl: string;
  readonly authType: string;

  /** Creates a test case and returns its key. */
  createTestCase(payload: ZephyrTestCasePayload): Promise<string>;
  /** Updates an existing test case in place. */
  updateTestCase(testCaseKey: string, payload: ZephyrTestCasePayload): Promise<void>;
  /** Replaces the test steps of a test case. */
  createTestSteps(testCaseKey: string, payload: ZephyrTestStepsPayload): Promise<void>;
  /** Links the test case to the Jira story, skipping when the link already exists. */
  linkStory(testCaseKey: string, story: Story): Promise<LinkStatus>;
  /** Deletes a test case. Used only by the API validation command. */
  deleteTestCase(testCaseKey: string): Promise<void>;
  /** Reads a test case back. Used by diagnostics to verify read access. */
  getTestCase(testCaseKey: string): Promise<ZephyrCase>;
  listTestCases(projectKey: string): Promise<ZephyrCase[]>;
  getTestSteps(testCaseKey: string): Promise<ZephyrStep[]>;
  getFolder(folderId: number): Promise<ZephyrFolder>;
  getProject(projectId: number): Promise<{ id: number; key: string }>;
  /** Read-only connectivity probe for diagnostics. */
  checkConnectivity(projectKey: string): Promise<ConnectivityResult>;
}
