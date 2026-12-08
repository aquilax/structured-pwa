import { beforeEach, expect, test, vi } from "vitest";
import { indexedDB } from "fake-indexeddb";
import { Message } from "./storage";
import { StorageAdapter } from "./localStorage";
import { createIndexedDBMessageStorage } from "./indexedDB";
import { createMessageStorageManager } from "./messageStorage";

const message = (id: string, namespace = "expenses"): Message => ({
  id,
  meta: { node: "node", ns: namespace, op: "ADD", message_id: "-", ts: 1 },
  data: { id },
});

const makeStorageAdapter = (messages: Message[]): StorageAdapter<{ messages: Message[] }> => {
  let state = { messages };
  return {
    get: () => state,
    set: (next) => {
      state = next;
      return state;
    },
  };
};

beforeEach(() => {
  vi.stubGlobal("indexedDB", indexedDB);
});

test("IndexedDB stores messages, indexes namespaces, replaces and removes records", async () => {
  const storage = await createIndexedDBMessageStorage(`storage-test-${Math.random()}`);
  await storage.append([message("1"), message("2", "home"), message("1")]);
  await storage.append([message("2", "other"), message("3"), message("3")]);

  expect((await storage.getAll()).map(({ id }) => id)).toEqual(["1", "2", "3"]);
  expect((await storage.getByNamespace("home")).map(({ id }) => id)).toEqual(["2"]);

  await storage.replaceAll([message("3")]);
  await storage.remove(["3"]);
  expect(await storage.getAll()).toEqual([]);
});

test("manager migrates from localStorage to IndexedDB while retaining the source", async () => {
  const adapter = makeStorageAdapter([message("1"), message("2")]);
  const databaseName = `migration-test-${Math.random()}`;
  const manager = await createMessageStorageManager("localStorage", adapter, databaseName);
  await manager.storage.append([message("3")]);

  await expect(manager.migrateToOther()).resolves.toEqual({ added: 3, total: 3 });
  expect((await manager.storage.getAll()).map(({ id }) => id)).toEqual(["1", "2", "3"]);
  const destination = await createIndexedDBMessageStorage(databaseName);
  expect((await destination.getAll()).map(({ id }) => id)).toEqual(["1", "2", "3"]);
});

test("manager migrates from IndexedDB to localStorage and preserves destination duplicates", async () => {
  const adapter = makeStorageAdapter([message("2"), message("4")]);
  const databaseName = `reverse-migration-test-${Math.random()}`;
  const manager = await createMessageStorageManager("indexedDB", adapter, databaseName);
  await manager.storage.append([message("1"), message("2"), message("3")]);

  await expect(manager.migrateToOther()).resolves.toEqual({ added: 2, total: 3 });
  expect((await adapter.get()).messages.map(({ id }) => id).sort()).toEqual(["1", "2", "3", "4"]);
  expect((await manager.storage.getAll()).map(({ id }) => id)).toEqual(["1", "2", "3"]);
});
