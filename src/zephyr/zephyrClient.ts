import axios, { AxiosInstance } from "axios";
import { config } from "../config/env";
import { attachHttpLogging } from "../utils/httpLogging";

/** HTTP client for a Zephyr v2-style API: static Bearer token auth, JSON, request logging. */
export function createZephyrHttpClient(baseUrl: string, logLabel: string): AxiosInstance {
  const client = axios.create({
    baseURL: baseUrl,
    headers: {
      Authorization: `Bearer ${config.zephyr.apiToken()}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    timeout: 20000,
  });
  attachHttpLogging(client, logLabel);
  return client;
}
