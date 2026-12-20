import type { ProxyOutbound } from "../core/types";

const textEncoder = new TextEncoder();

let cachedProxiesRaw: string | undefined;
let cachedProxies: readonly ProxyOutbound[] = [];

function encodeBasicAuth(username: string, password: string): string {
  const bytes = textEncoder.encode(`${username}:${password}`);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return `Proxy-Authorization: Basic ${btoa(binary)}\r\n`;
}

export function parseUpstreamUrl(urlStr: string): ProxyOutbound {
  const url = new URL(urlStr.trim());

  if (url.protocol !== "https:") {
    throw new Error(`Unsupported proxy protocol: ${url.protocol}`);
  }

  const server = url.hostname;
  if (!server) {
    throw new Error("Proxy URL missing hostname");
  }

  const port = url.port === "" ? 443 : Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid proxy port: ${url.port}`);
  }

  const hasAuth = url.username !== "" || url.password !== "";
  const proxyAuthorization = hasAuth
    ? encodeBasicAuth(decodeURIComponent(url.username), decodeURIComponent(url.password))
    : undefined;

  return {
    protocol: "https-connect",
    server,
    port,
    ...(proxyAuthorization ? { proxyAuthorization } : {}),
  };
}

export function parseProxies(raw: string): readonly ProxyOutbound[] {
  if (raw === cachedProxiesRaw) {
    return cachedProxies;
  }

  const entries = raw.split(",");
  const result: ProxyOutbound[] = [];
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i]!.trim();
    if (item !== "") {
      result.push(parseUpstreamUrl(item));
    }
  }

  cachedProxiesRaw = raw;
  cachedProxies = result;
  return cachedProxies;
}
