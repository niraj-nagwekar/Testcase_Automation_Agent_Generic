import * as path from "path";
import * as dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "..", "..", ".env") });

function optional(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

/** Throws a clear error when a required variable is missing. */
export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable ${name}. Set it in .env (see .env.example).`);
  }
  return value;
}

export const config = {
  jira: {
    baseUrl: () => requireEnv("JIRA_BASE_URL").replace(/\/+$/, ""),
    email: () => requireEnv("JIRA_EMAIL"),
    apiToken: () => requireEnv("JIRA_API_TOKEN"),
    acceptanceCriteriaField: optional("JIRA_ACCEPTANCE_CRITERIA_FIELD"),
  },
  zephyr: {
    /** Explicit ZEPHYR_BASE_URL; when empty the Zephyr Essential default endpoint is used. */
    baseUrlOverride: optional("ZEPHYR_BASE_URL").replace(/\/+$/, ""),
    apiToken: () => requireEnv("ZEPHYR_API_TOKEN"),
    projectKey: () => requireEnv("ZEPHYR_PROJECT_KEY"),
    projectKeyOptional: optional("ZEPHYR_PROJECT_KEY"),
    folderId: optional("ZEPHYR_FOLDER_ID"),
  },
  outputDir: path.resolve(__dirname, "..", "..", optional("OUTPUT_DIR", "src/output")),
};
