const STORAGE_KEY = "thesis:anonymous-viewer:v1";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let memoryId: string | null = null;
/** Storage blocked? Keep a stable ID for this tab instead of generating one per open. */
export function anonymousViewerId(
  storage: Pick<Storage, "getItem" | "setItem"> | null,
  random: () => string = () => crypto.randomUUID(),
) {
  try {
    const existing = storage?.getItem(STORAGE_KEY);
    if (existing && UUID_V4.test(existing)) {
      memoryId = existing;
      return existing;
    }
    const id = memoryId ?? random();
    storage?.setItem(STORAGE_KEY, id);
    memoryId = id;
    return id;
  } catch {
    return (memoryId ??= random());
  }
}
export function browserViewerId() {
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    /* Browser privacy settings. */
  }
  return anonymousViewerId(storage);
}
export function isPublicThesis(thesis: { uuid?: string; local?: boolean; demo?: boolean }) {
  return !!thesis.uuid && !thesis.local && !thesis.demo;
}
