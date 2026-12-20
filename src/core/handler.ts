import { errorPage, indexPage, subscriptionPage } from "../pages/index.ts";
import { processWebSocket } from "../network/websocket.ts";
import { parseUUIDs } from "../utils/array.ts";
import type { Env } from "./types.ts";
import { formatError } from "../utils/helpers.ts";

export async function handleRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  try {
    const upgradeHeader = request.headers.get("Upgrade");

    if (upgradeHeader && upgradeHeader.toLowerCase() === "websocket") {
      return processWebSocket(request, env, ctx);
    }

    const url = new URL(request.url);
    const { list: uuids } = parseUUIDs(env.UUID || "");
    const lowerPath = url.pathname.toLowerCase();

    for (const uuid of uuids) {
      if (lowerPath === `/${uuid.toLowerCase()}/sub`) {
        return await subscriptionPage(uuid, url);
      }
    }

    return await indexPage();
  } catch (err) {
    console.error(`Handler error: ${formatError(err)}`);
    return await errorPage();
  }
}
