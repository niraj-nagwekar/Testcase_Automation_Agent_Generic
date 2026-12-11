import axios, { AxiosInstance } from "axios";
import { config } from "../config/env";
import { attachHttpLogging } from "../utils/httpLogging";

let instance: AxiosInstance | undefined;

export function getJiraClient(): AxiosInstance {
  if (!instance) {
    instance = axios.create({
      baseURL: `${config.jira.baseUrl()}/rest/api/2`,
      auth: { username: config.jira.email(), password: config.jira.apiToken() },
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      timeout: 15000,
    });
    attachHttpLogging(instance, "Jira");
  }
  return instance;
}
