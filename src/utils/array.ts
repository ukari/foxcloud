export function contains<T>(arr: T[], value: T): boolean {
  return arr.includes(value);
}

export function filterEmpty(arr: string[]): string[] {
  return arr.filter((item) => item !== "");
}

export function splitAndFilter(str: string, separator: string): string[] {
  return filterEmpty(str.split(separator).map((item) => item.trim()));
}

let cachedUuidRaw: string | undefined;
let cachedUuidList: readonly string[] = [];
let cachedUuidSet: ReadonlySet<string> = new Set();

export function parseUUIDs(raw: string): {
  list: readonly string[];
  set: ReadonlySet<string>;
} {
  if (raw === cachedUuidRaw) {
    return { list: cachedUuidList, set: cachedUuidSet };
  }
  const list = splitAndFilter(raw, ",");
  const set = new Set(list.map((id) => id.toLowerCase()));
  cachedUuidRaw = raw;
  cachedUuidList = list;
  cachedUuidSet = set;
  return { list, set };
}
