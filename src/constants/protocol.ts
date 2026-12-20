const RESPONSE_V0 = new Uint8Array([0, 0]);
const RESPONSE_V1 = new Uint8Array([1, 0]);

export const Protocol = {
  TESTING_VERSION: 0,
  RELEASE_VERSION: 1,
  COMMAND_TCP: 1,
  COMMAND_UDP: 2,
  COMMAND_MUX: 3,
  ADDRESS_TYPE_IPV4: 1,
  ADDRESS_TYPE_DOMAIN: 2,
  ADDRESS_TYPE_IPV6: 3,
  RESPONSE_BYTES: (v: number): Uint8Array => {
    if (v === 0) return RESPONSE_V0;
    if (v === 1) return RESPONSE_V1;
    return new Uint8Array([v, 0]);
  },
} as const;
