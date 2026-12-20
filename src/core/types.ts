export interface Env {
  UUID: string;
  PROXIES: string;
}

export interface Destination {
  readonly address: string;
  readonly port: number;
  readonly addressType: number;
}

export interface DirectOutbound {
  readonly protocol: "direct";
}

export interface HttpsConnectOutbound {
  readonly protocol: "https-connect";
  readonly server: string;
  readonly port: number;
  readonly proxyAuthorization?: string;
}

export type ProxyOutbound = HttpsConnectOutbound;
export type Outbound = DirectOutbound | ProxyOutbound;

export interface Header {
  version: number;
  isUDP: boolean;
  address: string;
  addressType: number;
  port: number;
  rawData: ArrayBuffer;
}
