import { createRequire } from "node:module";
import path from "node:path";
import { isRemoteMode, remoteMutate } from "./backend-client.js";

const require = createRequire(import.meta.url);

function makeNoopService(logger = console) {
  return {
    async notify(payload = {}) {
      return { ok: false, skipped: true, reason: "notification-service-unavailable" };
    },
  };
}

export function createNotificationService(options = {}) {
  if (isRemoteMode()) {
    return {
      async notify(payload = {}) {
        try {
          return await remoteMutate("notify", payload);
        } catch (error) {
          options?.logger?.warn?.(`[notification-client] remote notify failed: ${error?.message || error}`);
          return { ok: false, skipped: false, reason: "remote-notify-error" };
        }
      },
    };
  }

  try {
    const notificationServicePath = path.join(process.cwd(), "src/services/notification-service.js");
    const { createNotificationService: createBotNotificationService } = require(notificationServicePath);
    if (typeof createBotNotificationService === "function") {
      return createBotNotificationService(options);
    }
  } catch (error) {
    options?.logger?.warn?.(`[notification-client] local notification import failed: ${error?.message || error}`);
  }

  return makeNoopService(options?.logger);
}
