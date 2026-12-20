import { connect } from "cloudflare:sockets";
import { Protocol } from "../constants/protocol";
import { formatError, safeReleaseLock } from "../utils/helpers";
import type { Destination, DirectOutbound, Header, HttpsConnectOutbound, Outbound, ProxyOutbound } from "../core/types";
import type { WebSocketTransport } from "./websocket";

interface DialResult {
  socket: Socket;
  leftover: Uint8Array | null;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const MAX_CONNECT_HEADER_BYTES = 8192;

let lastWorkingProxyId: string | null = null;

function getProxyId(p: ProxyOutbound): string {
  return `${p.protocol}://${p.server}:${p.port}`;
}

function shuffle<T>(array: readonly T[]): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

function findHeaderEnd(data: Uint8Array): number {
  for (let i = 0; i < data.length - 3; i++) {
    if (data[i] === 13 && data[i + 1] === 10 && data[i + 2] === 13 && data[i + 3] === 10) {
      return i + 4;
    }
  }
  return -1;
}

function formatTargetHost(target: Destination): string {
  return target.addressType === Protocol.ADDRESS_TYPE_IPV6
    ? `[${target.address}]:${target.port}`
    : `${target.address}:${target.port}`;
}

function verifyConnectStatus(headerBytes: Uint8Array): void {
  const headerText = textDecoder.decode(headerBytes);
  const lineEnd = headerText.indexOf("\r\n");
  const statusLine = lineEnd === -1 ? headerText : headerText.slice(0, lineEnd);
  if (!/^HTTP\/1\.[01] 200(?:\s|$)/i.test(statusLine)) {
    throw new Error(`HTTP CONNECT failed: ${statusLine}`);
  }
}

function createBaseSocket(outbound: Outbound, target: Destination): Socket {
  if (outbound.protocol === "direct") {
    return connect({ hostname: target.address, port: target.port }, { secureTransport: "off", allowHalfOpen: false });
  }

  return connect({ hostname: outbound.server, port: outbound.port }, { secureTransport: "on", allowHalfOpen: false });
}

async function doHttpConnect(
  writer: WritableStreamDefaultWriter<Uint8Array>,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  outbound: HttpsConnectOutbound,
  target: Destination,
): Promise<Uint8Array | null> {
  const hostPort = formatTargetHost(target);
  const auth = outbound.proxyAuthorization ?? "";
  const cmd =
    `CONNECT ${hostPort} HTTP/1.1\r\n` +
    `Host: ${hostPort}\r\n` +
    `User-Agent: Mozilla/5.0\r\n` +
    `Proxy-Connection: Keep-Alive\r\n` +
    `${auth}\r\n`;

  await writer.write(textEncoder.encode(cmd));

  let buffer: Uint8Array | null = null;
  while (true) {
    const { value, done } = await reader.read();
    if (done || !value) {
      throw new Error("Secondary proxy closed connection during HTTP CONNECT handshake");
    }

    if (buffer === null) {
      const headerEnd = findHeaderEnd(value);
      if (headerEnd !== -1) {
        verifyConnectStatus(value.subarray(0, headerEnd));
        return headerEnd < value.length ? value.subarray(headerEnd) : null;
      }
      if (value.length > MAX_CONNECT_HEADER_BYTES) {
        throw new Error("HTTP CONNECT response header too large");
      }
      buffer = value;
      continue;
    }

    if (buffer.length + value.length > MAX_CONNECT_HEADER_BYTES) {
      throw new Error("HTTP CONNECT response header too large");
    }

    const next = new Uint8Array(buffer.length + value.length);
    next.set(buffer, 0);
    next.set(value, buffer.length);
    buffer = next;

    const headerEnd = findHeaderEnd(buffer);
    if (headerEnd !== -1) {
      verifyConnectStatus(buffer.subarray(0, headerEnd));
      return headerEnd < buffer.length ? buffer.subarray(headerEnd) : null;
    }
  }
}

async function dial(outbound: Outbound, target: Destination, signal: AbortSignal): Promise<DialResult> {
  if (signal.aborted) {
    throw new Error("Client disconnected before upstream dial");
  }

  const socket = createBaseSocket(outbound, target);
  const onAbort = () => {
    socket.close();
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    await socket.opened;
  } catch (err) {
    socket.close();
    signal.removeEventListener("abort", onAbort);
    throw new Error(`TCP/TLS connect failed: ${formatError(err)}`);
  }

  if (outbound.protocol === "direct") {
    signal.removeEventListener("abort", onAbort);
    return { socket, leftover: null };
  }

  const writer = socket.writable.getWriter();
  const reader = socket.readable.getReader();
  try {
    const leftover = await doHttpConnect(writer, reader, outbound, target);
    return { socket, leftover };
  } catch (err) {
    socket.close();
    throw new Error(`HTTP CONNECT handshake failed: ${formatError(err)}`);
  } finally {
    signal.removeEventListener("abort", onAbort);
    safeReleaseLock(writer);
    safeReleaseLock(reader);
  }
}

async function connectWithProxies(
  target: Destination,
  proxies: readonly ProxyOutbound[],
  signal: AbortSignal,
): Promise<DialResult> {
  const candidates = proxies.length > 1 ? shuffle(proxies) : [...proxies];

  if (lastWorkingProxyId && candidates.length > 1) {
    const index = candidates.findIndex((p) => getProxyId(p) === lastWorkingProxyId);
    if (index > 0) {
      const [preferred] = candidates.splice(index, 1);
      if (preferred) {
        candidates.unshift(preferred);
      }
    }
  }

  let lastError: unknown;
  for (const proxy of candidates) {
    if (signal.aborted) {
      throw new Error("Client disconnected before proxy dial");
    }
    try {
      const result = await dial(proxy, target, signal);
      lastWorkingProxyId = getProxyId(proxy);
      return result;
    } catch (err) {
      lastError = err;
      if (signal.aborted) {
        throw err;
      }
      if (getProxyId(proxy) === lastWorkingProxyId) {
        lastWorkingProxyId = null;
      }
      console.error(`Secondary proxy ${proxy.server}:${proxy.port} failed: ${formatError(err)}`);
    }
  }

  throw lastError instanceof Error ? lastError : new Error("All secondary proxies failed");
}

export async function processTCP(
  transport: WebSocketTransport,
  header: Header,
  proxies: readonly ProxyOutbound[],
): Promise<void> {
  const target: Destination = {
    address: header.address,
    addressType: header.addressType,
    port: header.port,
  };

  const direct: DirectOutbound = { protocol: "direct" };
  const { socket, leftover } =
    proxies.length > 0
      ? await connectWithProxies(target, proxies, transport.signal)
      : await dial(direct, target, transport.signal);

  if (transport.signal.aborted) {
    socket.close();
    return;
  }

  const controller = new AbortController();
  const remoteWriter = socket.writable.getWriter();
  let cleanedUp = false;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    controller.abort();
    socket.close();
    transport.close();
    safeReleaseLock(remoteWriter);
  };

  try {
    transport.ws.send(Protocol.RESPONSE_BYTES(header.version));
    if (leftover && leftover.byteLength > 0) {
      transport.ws.send(leftover);
    }

    if (header.rawData.byteLength > 0) {
      await remoteWriter.write(header.rawData);
    }

    transport.attach((chunk) => {
      remoteWriter.write(chunk).catch(cleanup);
    }, cleanup);

    await socket.readable.pipeTo(
      new WritableStream<Uint8Array>({
        write(chunk) {
          if (!transport.signal.aborted) {
            transport.ws.send(chunk);
          }
        },
      }),
      { signal: controller.signal },
    );
  } catch (err) {
    if (!(err instanceof Error && err.name === "AbortError")) {
      console.error(`PipeTo error: ${formatError(err)}`);
    }
  } finally {
    cleanup();
  }
}
