import axios from "axios";
import { config } from "../config/env";
import { Story, StoryAttachment, StoryBundle, StoryComment } from "../models/Story";
import { getJiraClient } from "./jiraClient";

interface JiraIssue {
  id: string;
  key: string;
  fields: Record<string, any>;
}

const STORY_KEY_PATTERN = /^[A-Z][A-Z0-9_]+-\d+$/;

/** Flattens Atlassian Document Format (rich text) nodes into plain text. */
function adfToText(node: any): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  const children: any[] = Array.isArray(node.content) ? node.content : [];
  const text = children.map(adfToText).join("");
  return ["paragraph", "heading", "listItem", "codeBlock"].includes(node.type) ? `${text}\n` : text;
}

function fieldToText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(fieldToText).filter(Boolean).join("\n");
  if ((value as any).type === "doc") return adfToText(value).trim();
  const named = value as { value?: string; name?: string };
  return (named.value ?? named.name ?? JSON.stringify(value)).trim();
}

/** Pulls an "Acceptance Criteria" section out of a description when no dedicated field exists. */
function extractAcceptanceCriteria(description: string): string {
  const match = description.match(/acceptance criteria[:*\s]*\n?([\s\S]*)$/i);
  return match ? match[1].trim() : "";
}

function describeJiraError(error: unknown, storyKey: string): Error {
  if (!axios.isAxiosError(error)) return error instanceof Error ? error : new Error(String(error));
  const status = error.response?.status;
  switch (status) {
    case 401:
      return new Error("Jira authentication failed (401). Check JIRA_EMAIL and JIRA_API_TOKEN.");
    case 403:
      return new Error(`Jira denied access to ${storyKey} (403). Check the token's project permissions.`);
    case 404:
      return new Error(`Jira issue ${storyKey} was not found (404), or you do not have permission to view it.`);
    case undefined:
      return new Error(`Could not reach Jira (${error.code ?? error.message}). Check JIRA_BASE_URL and your network.`);
    default:
      return new Error(`Jira request failed with status ${status} for ${storyKey}.`);
  }
}

function parseComments(field: any): StoryComment[] {
  const comments: any[] = field?.comments ?? [];
  return comments.map((c) => ({
    id: String(c.id),
    author: c.author?.displayName ?? "",
    created: c.created ?? "",
    body: fieldToText(c.body),
  }));
}

function parseAttachments(field: any): StoryAttachment[] {
  const attachments: any[] = Array.isArray(field) ? field : [];
  return attachments.map((a) => ({
    id: String(a.id),
    filename: a.filename ?? "",
    mimeType: a.mimeType ?? "",
    size: Number(a.size ?? 0),
    created: a.created ?? "",
    author: a.author?.displayName ?? "",
    contentUrl: a.content ?? "",
    isImage: typeof a.mimeType === "string" && a.mimeType.startsWith("image/"),
    thumbnailUrl: a.thumbnail ?? null,
  }));
}

/** Fetches the story and attachment metadata, then completes comment pagination. */
export async function fetchStoryBundle(rawKey: string): Promise<StoryBundle> {
  const storyKey = rawKey.trim().toUpperCase();
  if (!STORY_KEY_PATTERN.test(storyKey)) {
    throw new Error(`Invalid story key "${rawKey}". Expected format like EX-1234.`);
  }

  const acField = config.jira.acceptanceCriteriaField;
  const fields = ["summary", "description", "labels", "priority", "components", "comment", "attachment"];
  if (acField) fields.push(acField);

  let issue: JiraIssue;
  try {
    const { data } = await getJiraClient().get<JiraIssue>(`/issue/${storyKey}`, {
      params: { fields: fields.join(",") },
    });
    issue = data;
  } catch (error) {
    throw describeJiraError(error, storyKey);
  }
  if (issue.key !== storyKey || !/^\d+$/.test(issue.id) || !Number.isSafeInteger(Number(issue.id)) || !issue.fields ||
      !fieldToText(issue.fields.summary)) {
    throw new Error(`Jira returned an incomplete or mismatched story for ${storyKey}.`);
  }

  const description = fieldToText(issue.fields.description);
  const acceptanceCriteria =
    (acField ? fieldToText(issue.fields[acField]) : "") || extractAcceptanceCriteria(description);

  const story: Story = {
    id: issue.id,
    storyId: issue.key,
    summary: fieldToText(issue.fields.summary),
    description,
    acceptanceCriteria,
    labels: issue.fields.labels ?? [],
    priority: issue.fields.priority?.name ?? "",
    components: (issue.fields.components ?? []).map((c: { name: string }) => c.name),
  };
  const comments = parseComments(issue.fields.comment);
  const total = issue.fields.comment?.total;
  if (!Number.isInteger(total) || total < comments.length || issue.fields.comment.startAt !== 0) {
    throw new Error(`Jira returned incomplete comment pagination metadata for ${storyKey}.`);
  }
  if (typeof total === "number" && total > comments.length) {
    while (comments.length < total) {
      const { data } = await getJiraClient().get(`/issue/${storyKey}/comment`, {
        params: { startAt: comments.length, maxResults: 100 },
      });
      const page = parseComments(data);
      if (!page.length || data.startAt !== comments.length || data.total !== total ||
          comments.length + page.length > total ||
          page.some((comment) => comments.some((existing) => existing.id === comment.id))) {
        throw new Error(`Jira comment pagination for ${storyKey} did not advance; no synchronization performed.`);
      }
      comments.push(...page);
    }
  }

  return {
    story,
    comments,
    attachments: parseAttachments(issue.fields.attachment),
  };
}

export async function getStory(rawKey: string): Promise<Story> {
  return (await fetchStoryBundle(rawKey)).story;
}
