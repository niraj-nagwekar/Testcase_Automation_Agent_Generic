import axios, { AxiosInstance } from "axios";
import { Story } from "../models/Story";
import { config } from "../config/env";
import { attachHttpLogging } from "../utils/httpLogging";
import { ConnectivityResult, IZephyrProvider, LinkStatus, ZephyrProviderName, ZephyrCase, ZephyrStep, ZephyrFolder } from "./provider";
import { createZephyrHttpClient } from "./zephyrClient";
import { ZephyrTestCasePayload, ZephyrTestStepsPayload } from "./zephyrPreview";

/**
 * Shared implementation for Zephyr products exposing the v2-style REST API
 * (Zephyr Scale Cloud and Zephyr Essential Cloud share routes and payloads).
 */
export abstract class BaseZephyrV2Provider implements IZephyrProvider {
  abstract readonly name: ZephyrProviderName;
  readonly authType = "Bearer token (static API token in ZEPHYR_API_TOKEN)";

  private client: AxiosInstance | undefined;

  constructor(readonly baseUrl: string) {}

  protected getClient(): AxiosInstance {
    if (!this.client) {
      this.client = createZephyrHttpClient(this.baseUrl, `Zephyr:${this.name}`);
    }
    return this.client;
  }

  async createTestCase(payload: ZephyrTestCasePayload): Promise<string> {
    const { data } = await this.getClient().post<{ key: string }>("/testcases", payload);
    return data.key;
  }

  async updateTestCase(testCaseKey: string, payload: ZephyrTestCasePayload): Promise<void> {
    // PUT requires the complete object as returned by GET; merge the updatable fields into it.
    const client = this.getClient();
    const { data: existing } = await client.get<Record<string, unknown>>(`/testcases/${testCaseKey}`);
    await client.put(`/testcases/${testCaseKey}`, {
      ...existing,
      name: payload.name,
      objective: payload.objective,
      precondition: payload.precondition,
      labels: payload.labels,
    });
  }

  async createTestSteps(testCaseKey: string, payload: ZephyrTestStepsPayload): Promise<void> {
    await this.getClient().post(`/testcases/${testCaseKey}/teststeps`, payload);
  }

  async linkStory(testCaseKey: string, story: Story): Promise<LinkStatus> {
    const client = this.getClient();
    const { data } = await client.get<{ issues?: Array<{ issueId: number }> }>(
      `/testcases/${testCaseKey}/links`
    );
    if (!Array.isArray(data.issues) || data.issues.some((issue) => !Number.isSafeInteger(issue.issueId))) {
      throw new Error(`Invalid Zephyr story-link response for ${testCaseKey}.`);
    }
    const alreadyLinked = data.issues.some((link) => Number(link.issueId) === Number(story.id));
    if (alreadyLinked) return "already-linked";

    await client.post(`/testcases/${testCaseKey}/links/issues`, { issueId: Number(story.id) });
    return "linked";
  }

  abstract deleteTestCase(testCaseKey: string): Promise<void>;

  async getTestCase(testCaseKey: string): Promise<ZephyrCase> {
    const { data } = await this.getClient().get<ZephyrCase>(
      `/testcases/${testCaseKey}`
    );
    if (data.key !== testCaseKey || !Array.isArray(data.labels) ||
        !data.labels.every((label) => typeof label === "string") || !Array.isArray(data.links?.issues) ||
        data.links.issues.some((issue) => !Number.isSafeInteger(issue.issueId))) {
      throw new Error(`Invalid Zephyr case identity, labels or links returned for ${testCaseKey}.`);
    }
    return data;
  }

  private async readPages<T>(route: string, params: Record<string, string> = {}): Promise<T[]> {
    const values: T[] = [];
    let startAt = 0;
    let total: number | undefined;
    while (true) {
      const { data } = await this.getClient().get<{
        startAt: number; total: number; isLast: boolean; values: T[];
      }>(route, { params: { ...params, startAt, maxResults: 100 } });
      if (!Array.isArray(data.values) || data.startAt !== startAt ||
          !Number.isInteger(data.total) || data.total < 0 || typeof data.isLast !== "boolean" ||
          (total !== undefined && total !== data.total)) {
        throw new Error(`Invalid Zephyr pagination response for ${route}.`);
      }
      total = data.total;
      values.push(...data.values);
      if (data.isLast && values.length === data.total) return values;
      if (data.isLast || values.length >= data.total) {
        throw new Error(`Inconsistent Zephyr pagination totals for ${route}.`);
      }
      if (!data.values.length) throw new Error(`Zephyr pagination did not advance for ${route}.`);
      startAt += data.values.length;
    }
  }

  async listTestCases(projectKey: string): Promise<ZephyrCase[]> {
    const cases = await this.readPages<ZephyrCase>("/testcases", { projectKey });
    for (const tc of cases) {
      if (typeof tc.key !== "string" || !tc.key.startsWith(`${projectKey}-T`) || typeof tc.name !== "string" ||
          !Array.isArray(tc.labels) || !tc.labels.every((label) => typeof label === "string") ||
          !Array.isArray(tc.links?.issues) || tc.links.issues.some((issue) => !Number.isSafeInteger(issue.issueId))) {
        throw new Error("Invalid Zephyr case discovery response; cannot safely choose a destination.");
      }
      if (new Set(cases.map((tc) => tc.key)).size !== cases.length) {
        throw new Error("Duplicate Zephyr page entries; discovery is inconsistent. Retry after other edits stop.");
      }
    }
    return cases;
  }

  async getTestSteps(testCaseKey: string): Promise<ZephyrStep[]> {
    return this.readPages<ZephyrStep>(`/testcases/${testCaseKey}/teststeps`);
  }

  async getFolder(folderId: number): Promise<ZephyrFolder> {
    const { data } = await this.getClient().get<ZephyrFolder>(`/folders/${folderId}`);
    if (data.id !== folderId || data.folderType !== "TEST_CASE" || !Number.isSafeInteger(data.project?.id)) {
      throw new Error(`Invalid Zephyr test-case folder ${folderId}.`);
    }
    return data;
  }

  async getProject(projectId: number): Promise<{ id: number; key: string }> {
    const { data } = await this.getClient().get<{ id: number; key: string }>(`/projects/${projectId}`);
    if (data.id !== projectId || typeof data.key !== "string" || !data.key.trim()) {
      throw new Error(`Invalid Zephyr project ${projectId}.`);
    }
    return data;
  }

  async checkConnectivity(projectKey: string): Promise<ConnectivityResult> {
    try {
      // Read-only probe; never writes anything.
      const client = axios.create({
        baseURL: this.baseUrl,
        headers: { Authorization: `Bearer ${config.zephyr.apiToken()}`, Accept: "application/json" },
        timeout: 20000,
      });
      attachHttpLogging(client, `Zephyr:${this.name}`);
      const { status, data } = await client.get("/testcases", {
        params: { projectKey, maxResults: 1 },
      });
      const total = typeof data?.total === "number" ? `${data.total} test case(s) visible` : "response received";
      return { ok: true, detail: `HTTP ${status}; ${total} in project ${projectKey}` };
    } catch (error) {
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        return {
          ok: false,
          detail: status ? `HTTP ${status}` : `No response (${error.code ?? "request failure"})`,
        };
      }
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }
}
