import { connect } from "cloudflare:sockets";
import { Protocol } from "../constants/protocol";
import type { Header } from "../core/types";
import type { WebSocketTransport } from "./websocket";
import { formatError, safeReleaseLock } from "../utils/helpers";

export async function processDNS(transport: WebSocketTransport, header: Header): Promise<void> {
  if (transport.signal.aborted) {
    return;
  }

  const socket = connect({ hostname: "8.8.8.8", port: 53 }, { secureTransport: "off", allowHalfOpen: false });

  const controller = new AbortController();
  const writer = socket.writable.getWriter();
  let cleanedUp = false;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    controller.abort();
    socket.close();
    transport.close();
    safeReleaseLock(writer);
  };

  const onClientAbort = () => {
    cleanup();
  };
  transport.signal.addEventListener("abort", onClientAbort, { once: true });

  try {
    await socket.opened;

    if (header.rawData.byteLength > 0) {
      await writer.write(header.rawData);
    }

    transport.attach((chunk) => {
      writer.write(chunk).catch(cleanup);
    }, cleanup);

    const reader = socket.readable.getReader();
    let firstChunk: Uint8Array;
    try {
      const { done, value } = await reader.read();
      if (done || !value) {
        throw new Error("DNS connection closed before response");
      }
      firstChunk = value;
    } finally {
      safeReleaseLock(reader);
    }

    if (transport.signal.aborted) {
      return;
    }

    const prefix = Protocol.RESPONSE_BYTES(header.version);
    const combined = new Uint8Array(prefix.byteLength + firstChunk.byteLength);
    combined.set(prefix, 0);
    combined.set(firstChunk, prefix.byteLength);
    transport.ws.send(combined);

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
      console.error(`DNS handling error: ${formatError(err)}`);
    }
  } finally {
    transport.signal.removeEventListener("abort", onClientAbort);
    cleanup();
  }
}
