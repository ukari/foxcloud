import { Protocol } from "../constants/protocol";
import type { Header } from "../core/types";

export type { Header };

const textDecoder = new TextDecoder();
const EMPTY_BUFFER = new ArrayBuffer(0);

function parseUUID(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 1; i < 17; i++) {
    parts.push(bytes[i]!.toString(16).padStart(2, "0"));
    if (i === 4 || i === 6 || i === 8 || i === 10) {
      parts.push("-");
    }
  }
  return parts.join("");
}

export function processHeader(value: ArrayBuffer, uuidSet: ReadonlySet<string>): Header {
  if (value.byteLength < 24) {
    throw new Error("invalid protocol header");
  }

  const bytes = new Uint8Array(value);
  const version = bytes[0]!;
  if (version !== Protocol.RELEASE_VERSION && version !== Protocol.TESTING_VERSION) {
    throw new Error(`invalid protocol version ${version}`);
  }

  const uuidString = parseUUID(bytes);
  if (!uuidSet.has(uuidString)) {
    throw new Error(`invalid user ${uuidString}`);
  }

  const optionLength = bytes[17]!;
  const commandIndex = 18 + optionLength;
  const portIndex = commandIndex + 1;
  const addressTypeIndex = portIndex + 2;

  if (value.byteLength < addressTypeIndex + 1) {
    throw new Error("invalid protocol header length");
  }

  const command = bytes[commandIndex]!;
  if (command !== Protocol.COMMAND_TCP && command !== Protocol.COMMAND_UDP) {
    throw new Error(`unsupported command ${command}`);
  }

  const dataView = new DataView(value);
  const remotePort = dataView.getUint16(portIndex);
  if (remotePort === 0) {
    throw new Error("invalid target port 0");
  }

  const addressType = bytes[addressTypeIndex]!;
  let remoteAddress = "";
  let addressLength = 0;
  let addressValueIndex = 0;

  switch (addressType) {
    case Protocol.ADDRESS_TYPE_IPV4:
      addressLength = 4;
      addressValueIndex = addressTypeIndex + 1;
      if (value.byteLength < addressValueIndex + addressLength) {
        throw new Error("invalid IPv4 address length");
      }
      remoteAddress = `${bytes[addressValueIndex]!}.${bytes[addressValueIndex + 1]!}.${bytes[addressValueIndex + 2]!}.${bytes[addressValueIndex + 3]!}`;
      break;
    case Protocol.ADDRESS_TYPE_DOMAIN: {
      const domainLengthIndex = addressTypeIndex + 1;
      if (value.byteLength < domainLengthIndex + 1) {
        throw new Error("invalid domain length");
      }
      addressLength = bytes[domainLengthIndex]!;
      addressValueIndex = domainLengthIndex + 1;
      if (addressLength === 0 || value.byteLength < addressValueIndex + addressLength) {
        throw new Error("invalid domain address length");
      }
      remoteAddress = textDecoder.decode(bytes.subarray(addressValueIndex, addressValueIndex + addressLength));
      break;
    }
    case Protocol.ADDRESS_TYPE_IPV6: {
      addressLength = 16;
      addressValueIndex = addressTypeIndex + 1;
      if (value.byteLength < addressValueIndex + addressLength) {
        throw new Error("invalid IPv6 address length");
      }
      const segments: string[] = new Array<string>(8);
      for (let i = 0; i < 8; i++) {
        segments[i] = dataView.getUint16(addressValueIndex + i * 2).toString(16);
      }
      remoteAddress = segments.join(":");
      break;
    }
    default:
      throw new Error(`invalid address type ${addressType}`);
  }

  const payloadOffset = addressValueIndex + addressLength;
  const rawData = payloadOffset < value.byteLength ? value.slice(payloadOffset) : EMPTY_BUFFER;

  return {
    version,
    isUDP: command === Protocol.COMMAND_UDP,
    address: remoteAddress,
    addressType,
    port: remotePort,
    rawData,
  };
}
