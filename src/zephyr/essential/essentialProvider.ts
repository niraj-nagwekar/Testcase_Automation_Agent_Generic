import { BaseZephyrV2Provider } from "../baseProvider";
import { ZephyrProviderName } from "../provider";

export const ZEPHYR_ESSENTIAL_DEFAULT_BASE_URL = "https://prod-api.zephyr4jiracloud.com/v2";

/**
 * Zephyr Essential Cloud (formerly Zephyr Squad; token issuer com.thed.zephyr.je).
 * Per SmartBear's docs the Essential Cloud API mirrors the Scale v2 surface:
 * base https://prod-api.zephyr4jiracloud.com/v2, plain Bearer auth, /testcases routes.
 */
export class ZephyrEssentialProvider extends BaseZephyrV2Provider {
  readonly name: ZephyrProviderName = "essential";

  constructor(baseUrl: string = ZEPHYR_ESSENTIAL_DEFAULT_BASE_URL) {
    super(baseUrl);
  }

  async deleteTestCase(testCaseKey: string): Promise<void> {
    await this.getClient().delete(`/testcases/${testCaseKey}`);
  }
}
