import { processHeader } from "../protocols/index";
import { processTCP } from "./tcp";
import { processDNS } from "./dns";
import { parseProxies } from "./proxy";
import { parseUUIDs } from "../utils/array";
import type { Env } from "../core/types";
import { formatError, safeCloseWebSocket } from "../utils/helpers";

const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

export interface WebSocketTransport {
  readonly ws: WebSocket;
  readonly signal: AbortSignal;
  readFirstFrame(timeoutMs?: number): Promise<ArrayBuffer>;
  attach(onData: (chunk: ArrayBuffer) => void, onClose: () => void): void;
  close(): void;
}

function decodeEarlyData(earlyData: string): ArrayBuffer {
  const normalized = earlyData.replaceAll("-", "+").replaceAll("_", "/");
  const padLength = (4 - (normalized.length % 4)) % 4;
  const base64 = padLength === 0 ? normalized : normalized.padEnd(normalized.length + padLength, "=");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function createWebSocketTransport(ws: WebSocket): WebSocketTransport {
  const controller = new AbortController();
  let closed = false;
  let bufferedBytes = 0;
  let bufferedFrames: ArrayBuffer[] = [];
  let waitingFirst: {
    resolve: (buf: ArrayBuffer) => void;
    reject: (err: Error) => void;
    timer: number;
  } | null = null;
  let attached: {
    onData: (chunk: ArrayBuffer) => void;
    onClose: () => void;
  } | null = null;

  const shutdown = (reason?: Error) => {
    if (closed) return;
    closed = true;
    bufferedFrames = [];
    bufferedBytes = 0;
    controller.abort();

    if (waitingFirst) {
      clearTimeout(waitingFirst.timer);
      const pending = waitingFirst;
      waitingFirst = null;
      pending.reject(reason ?? new Error("WebSocket closed"));
    }

    if (attached) {
      const target = attached;
      attached = null;
      target.onClose();
    }
  };

  ws.addEventListener(
    "message",
    (e: MessageEvent) => {
      if (closed) return;

      if (typeof e.data === "string") {
        shutdown(new Error("Invalid protocol: expected binary data, received string"));
        safeCloseWebSocket(ws);
        return;
      }

      const chunk = e.data as ArrayBuffer;

      if (attached) {
        attached.onData(chunk);
        return;
      }

      if (waitingFirst) {
        clearTimeout(waitingFirst.timer);
        const pending = waitingFirst;
        waitingFirst = null;
        pending.resolve(chunk);
        return;
      }

      bufferedBytes += chunk.byteLength;
      if (bufferedBytes > MAX_BUFFERED_BYTES) {
        shutdown(new Error("Early frame buffer limit exceeded"));
        safeCloseWebSocket(ws);
        return;
      }
      bufferedFrames.push(chunk);
    },
    { signal: controller.signal },
  );

  ws.addEventListener(
    "close",
    (e: CloseEvent) => {
      shutdown(new Error(`WebSocket closed (code: ${e.code})`));
    },
    { signal: controller.signal },
  );

  ws.addEventListener(
    "error",
    (e: Event) => {
      const cause =
        e instanceof ErrorEvent && e.error instanceof Error ? e.error : new Error("WebSocket connection error");
      shutdown(cause);
    },
    { signal: controller.signal },
  );

  return {
    ws,
    signal: controller.signal,
    readFirstFrame(timeoutMs = 10000): Promise<ArrayBuffer> {
      if (bufferedFrames.length > 0) {
        const first = bufferedFrames.shift()!;
        bufferedBytes -= first.byteLength;
        return Promise.resolve(first);
      }
      if (closed) {
        return Promise.reject(new Error("WebSocket closed before header"));
      }
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (waitingFirst) {
            waitingFirst = null;
            reject(new Error("Receive protocol header timeout"));
          }
        }, timeoutMs);
        waitingFirst = { resolve, reject, timer };
      });
    },
    attach(onData, onClose) {
      if (closed) {
        onClose();
        return;
      }
      if (bufferedFrames.length > 0) {
        const frames = bufferedFrames;
        bufferedFrames = [];
        bufferedBytes = 0;
        for (let i = 0; i < frames.length; i++) {
          onData(frames[i]!);
        }
      }
      if (!closed) {
        attached = { onData, onClose };
      }
    },
    close() {
      attached = null;
      shutdown();
      safeCloseWebSocket(ws);
    },
  };
}

async function handleSession(transport: WebSocketTransport, request: Request, env: Env): Promise<void> {
  try {
    const { set: uuidSet } = parseUUIDs(env.UUID || "");
    const proxies = parseProxies(env.PROXIES || "");

    const earlyDataHeader = request.headers.get("Sec-WebSocket-Protocol");
    const rawHeader = earlyDataHeader ? decodeEarlyData(earlyDataHeader) : await transport.readFirstFrame();

    const header = processHeader(rawHeader, uuidSet);

    if (header.isUDP) {
      if (header.port === 53) {
        await processDNS(transport, header);
      } else {
        throw new Error("UDP transport is unsupported");
      }
    } else {
      await processTCP(transport, header, proxies);
    }
  } catch (err) {
    console.error(`Session handling error: ${formatError(err)}`);
  } finally {
    transport.close();
  }
}

export function processWebSocket(request: Request, env: Env, ctx: ExecutionContext): Response {
  const { 0: client, 1: server } = new WebSocketPair();

  server.accept();
  const transport = createWebSocketTransport(server);
  ctx.waitUntil(handleSession(transport, request, env));

  const responseHeaders = new Headers();
  const earlyDataHeader = request.headers.get("Sec-WebSocket-Protocol");
  if (earlyDataHeader) {
    responseHeaders.set("Sec-WebSocket-Protocol", earlyDataHeader);
  }

  return new Response(null, {
    status: 101,
    webSocket: client,
    headers: responseHeaders,
  });
}
