import { config } from "../config/env";
import { logger } from "../utils/logger";
import { getZephyrProvider } from "./providerFactory";

/** Verify access without modifying remote data. */
export async function zephyrDiagnose(): Promise<void> {
  const provider = getZephyrProvider();
  const projectKey = config.zephyr.projectKey();
  config.zephyr.apiToken();
  logger.info(`Provider: ${provider.name}; base URL: ${provider.baseUrl}; project: ${projectKey}`);
  const result = await provider.checkConnectivity(projectKey);
  if (!result.ok) throw new Error(`Zephyr connectivity failed: ${result.detail}`);
  logger.info(`Connectivity: OK - ${result.detail}`);
}
