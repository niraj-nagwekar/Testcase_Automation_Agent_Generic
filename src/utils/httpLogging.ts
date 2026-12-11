import { AxiosError, AxiosInstance } from "axios";
import { logger } from "./logger";

/** Logs every request/response of an axios instance (NFR: log all API interactions). Never logs headers or bodies. */
export function attachHttpLogging(client: AxiosInstance, name: string): void {
  client.interceptors.request.use((config) => {
    logger.info(`[${name}] -> ${config.method?.toUpperCase()} ${config.baseURL ?? ""}${config.url ?? ""}`);
    return config;
  });

  client.interceptors.response.use(
    (response) => {
      logger.info(`[${name}] <- ${response.status} ${response.config.url ?? ""}`);
      return response;
    },
    (error: AxiosError) => {
      const status = error.response?.status ?? "no response";
      logger.error(`[${name}] <- ${status} ${error.config?.url ?? ""} ${error.message}`);
      return Promise.reject(error);
    }
  );
}
