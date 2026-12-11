import { config } from "../config/env";
import { ZephyrEssentialProvider, ZEPHYR_ESSENTIAL_DEFAULT_BASE_URL } from "./essential/essentialProvider";
import { IZephyrProvider } from "./provider";

const LEGACY_SCALE_BASE_URL = "https://api.zephyrscale.smartbear.com/v2";

/** This agent targets Zephyr Essential Cloud only. */
export function getZephyrProvider(): IZephyrProvider {
  let baseUrl = config.zephyr.baseUrlOverride || ZEPHYR_ESSENTIAL_DEFAULT_BASE_URL;
  if (baseUrl === LEGACY_SCALE_BASE_URL) {
    throw new Error("Zephyr Scale is not supported. Configure the Zephyr Essential endpoint explicitly.");
  }
  return new ZephyrEssentialProvider(baseUrl);
}
