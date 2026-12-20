export function formatError(err: unknown): string {
  if (err instanceof Error) {
    return err.message ? `${err.name}: ${err.message}` : err.name;
  }
  return String(err);
}

export function safeCloseWebSocket(ws: WebSocket): void {
  try {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CLOSING) {
      ws.close();
    }
  } catch (err) {
    console.error(`Error closing WebSocket: ${formatError(err)}`);
  }
}

export function safeReleaseLock(lock: { releaseLock(): void }): void {
  try {
    lock.releaseLock();
  } catch (err) {
    void err;
  }
}
