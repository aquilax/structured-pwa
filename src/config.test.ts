import { expect, test } from "vitest";
import { normalizeConfig } from "./config";

test("existing configs default to localStorage", () => {
  expect(normalizeConfig(undefined).messageStorageBackend).toBe("localStorage");
});

test("normalization retains the selected IndexedDB backend", () => {
  expect(normalizeConfig({ messageStorageBackend: "indexedDB" }).messageStorageBackend).toBe("indexedDB");
});

test("unknown storage backend values fall back to localStorage", () => {
  expect(normalizeConfig({ messageStorageBackend: "unknown" } as never).messageStorageBackend).toBe("localStorage");
});
