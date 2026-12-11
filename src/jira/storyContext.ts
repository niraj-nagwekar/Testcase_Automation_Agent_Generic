import { StoryAttachment, StoryBundle } from "../models/Story";

/**
 * Extension point for richer attachment analysis (screenshot analysis, OCR,
 * image-based requirements extraction). The default implementation only
 * interprets the filename; swap it for an OCR-backed analyzer later without
 * touching the context builder.
 */
export type AttachmentAnalyzer = (attachment: StoryAttachment) => string;

/** Humanizes a filename into a possible design reference, e.g. "DarkMode_Mockup_Login.png" -> "Dark Mode Mockup Login". */
export const filenameAnalyzer: AttachmentAnalyzer = (attachment) => {
  const base = attachment.filename.replace(/\.[^.]+$/, "");
  const words = base
    .replace(/[-_.]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (/^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word));
  return words.join(" ") || attachment.filename;
};

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

const formatDate = (iso: string) => (iso ? iso.slice(0, 10) : "unknown date");

/**
 * Combines everything fetched from Jira into one markdown document.
 * This is the single source of requirements given to the AI.
 */
export function buildStoryContext(bundle: StoryBundle, analyzer: AttachmentAnalyzer = filenameAnalyzer): string {
  const { story, comments, attachments } = bundle;

  const lines: string[] = [
    `# Story Context - ${story.storyId}`,
    "",
    `Summary: ${story.summary}`,
    `Priority: ${story.priority || "n/a"}`,
    `Labels: ${story.labels.join(", ") || "none"}`,
    `Components: ${story.components.join(", ") || "none"}`,
    "",
    "## Description",
    "",
    story.description || "(none)",
    "",
    "## Acceptance Criteria",
    "",
    story.acceptanceCriteria || "(none)",
    "",
    "## Comments",
    "",
  ];

  if (comments.length === 0) {
    lines.push("No comments.");
  } else {
    for (const comment of comments) {
      lines.push(`### ${comment.author || "Unknown"} (${formatDate(comment.created)})`, "", comment.body, "");
    }
  }

  lines.push("", "## Attachments", "");
  if (attachments.length === 0) {
    lines.push("No attachments.");
  } else {
    lines.push(
      "| Filename | Type | Size | Image | Added by | Date |",
      "|----------|------|------|-------|----------|------|",
      ...attachments.map(
        (a) =>
          `| ${a.filename} | ${a.mimeType} | ${formatSize(a.size)} | ${a.isImage ? "yes" : "no"} | ${a.author} | ${formatDate(a.created)} |`
      )
    );
    const images = attachments.filter((a) => a.isImage);
    if (images.length > 0) {
      lines.push("", "### Attachment Summaries", "");
      for (const image of images) {
        lines.push("Attachment:", image.filename, "", "Possible Design Reference:", analyzer(image), "");
      }
      lines.push(
        "The image contents are not included here (no OCR yet); treat each image as a design",
        "reference for the screen or feature its name suggests."
      );
    }
  }
  lines.push("");

  return lines.join("\n");
}

