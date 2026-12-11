import { Story, StoryAttachment, StoryComment } from "../models/Story";

/** Sections of a Zephyr-friendly test case description, in order. */
export const DESCRIPTION_SECTIONS = [
  "Objective",
  "Scope",
  "Requirements Covered",
  "Business Rules",
  "Risks",
  "Out of Scope",
] as const;

/** Instructions appended to the AI prompt so the model returns a testCaseDescription. */
export const DESCRIPTION_INSTRUCTIONS = `Also produce "testCaseDescription": a Zephyr-friendly description of the whole test case in concise QA wording.
It must contain exactly these sections, each as "Section:" on its own line followed by short bullet lines:
${DESCRIPTION_SECTIONS.join(", ")}.
Rules for the description:
- Objective must summarize the whole story's description, requirements and acceptance criteria,
  including key rules and exceptions; never substitute a title-only validation statement.
- Remove duplication; consolidate overlapping acceptance criteria into single requirement lines.
- Include critical information from the comments (clarifications, limitations, decisions).
- Mention attachment names when they are relevant design references.
- Plain text only: section headings and hyphen bullets, no markdown.`;

const dedupe = (lines: string[]): string[] => {
  const seen = new Set<string>();
  return lines.filter((line) => {
    const key = line.toLowerCase().replace(/\s+/g, " ").trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** Splits acceptance criteria into consolidated, de-duplicated requirement lines. */
function consolidateAcceptanceCriteria(acceptanceCriteria: string): string[] {
  const lines = acceptanceCriteria
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s*#\-•]+/, "").replace(/\*/g, "").trim())
    .filter((line) => line.length > 8);
  return dedupe(lines);
}

const RULE_PATTERN = /\bmust\b|\bshould\b|\bnever\b|\bonly\b|\balways\b|\bcannot\b|can't/i;
const RISK_PATTERN = /risk|limitation|issue|bug|does not|doesn't|won't|not possible|concern|workaround/i;

function extractLines(text: string, pattern: RegExp, max: number): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s*#\-•]+/, "").replace(/\*/g, "").trim())
    .filter((line) => line.length > 15 && pattern.test(line));
  return dedupe(lines).slice(0, max);
}

function section(title: string, bullets: string[], fallback: string): string[] {
  return [`${title}:`, ...(bullets.length > 0 ? bullets.map((b) => `- ${b}`) : [`- ${fallback}`]), ""];
}

/**
 * Deterministic description used when the AI does not return one
 * (and for data migrated from older formats).
 */
export function buildFallbackDescription(
  story: Story,
  comments: StoryComment[] = [],
  attachments: StoryAttachment[] = [],
  objective: string
): string {
  const commentText = comments.map((c) => c.body).join("\n");
  const imageNames = attachments.filter((a) => a.isImage).map((a) => a.filename);

  const lines: string[] = [
    ...section(
      "Objective",
      [objective],
      ""
    ),
    ...section(
      "Scope",
      [
        "Single consolidated test case covering the scenarios generated for this story",
        story.components.length > 0 ? `Components: ${story.components.join(", ")}` : "",
      ].filter(Boolean),
      "Behaviour described by the story"
    ),
    ...section(
      "Requirements Covered",
      consolidateAcceptanceCriteria(story.acceptanceCriteria),
      "Requirements from the story description"
    ),
    ...section(
      "Business Rules",
      extractLines(`${story.description}\n${commentText}`, RULE_PATTERN, 10),
      "See acceptance criteria"
    ),
    ...section(
      "Risks",
      [
        "Regression impact on existing behaviour",
        ...extractLines(commentText, RISK_PATTERN, 5),
      ],
      ""
    ),
    ...section(
      "Out of Scope",
      [
        "Scope not specified in the story requires confirmation",
        imageNames.length > 0
          ? `Pixel-perfect comparison against design references (${imageNames.join(", ")})`
          : "Visual design sign-off",
      ],
      ""
    ),
  ];

  return lines.join("\n").trim();
}
