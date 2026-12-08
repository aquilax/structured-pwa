import { expect, test, vi } from "vitest";
import { Message } from "./storage";
import { createCachedMessageStorage, MessageStorage, migrateMessageStorage } from "./messageStorage";

const message = (id: string): Message => ({
  id,
  meta: { node: "node", ns: "expenses", op: "ADD", message_id: "-", ts: 1 },
  data: { id },
});

class MockStorage implements MessageStorage {
  constructor(private messages: Message[]) {}

  async getAll() {
    return [...this.messages];
  }

  async getByNamespace(namespace: string) {
    return this.messages.filter((item) => item.meta.ns === namespace);
  }

  async append(messages: Message[]) {
    const ids = new Set(this.messages.map(({ id }) => id));
    this.messages.push(...messages.filter(({ id }) => {
      if (ids.has(id)) return false;
      ids.add(id);
      return true;
    }));
  }

  async replaceAll(messages: Message[]) {
    this.messages = [...messages];
  }

  async remove(ids: string[]) {
    const idsToRemove = new Set(ids);
    this.messages = this.messages.filter(({ id }) => !idsToRemove.has(id));
  }
}

test("migration merges by ID and retains the source", async () => {
  const source = new MockStorage([message("1"), message("2"), message("2")]);
  const destination = new MockStorage([message("2"), message("3")]);

  await expect(migrateMessageStorage(source, destination)).resolves.toEqual({ added: 1, total: 3 });
  expect((await destination.getAll()).map(({ id }) => id)).toEqual(["2", "3", "1"]);
  expect((await source.getAll()).map(({ id }) => id)).toEqual(["1", "2", "2"]);
});

test("migration reports destination write failures without changing source", async () => {
  const source = new MockStorage([message("1")]);
  const destination = new MockStorage([]);
  destination.append = async () => {
    throw new Error("storage unavailable");
  };

  await expect(migrateMessageStorage(source, destination)).rejects.toThrow("storage unavailable");
  expect((await source.getAll()).map(({ id }) => id)).toEqual(["1"]);
});

test("cached storage reuses reads and invalidates them after append", async () => {
  const storage = new MockStorage([message("1")]);
  const getAll = vi.spyOn(storage, "getAll");
  const getByNamespace = vi.spyOn(storage, "getByNamespace");
  const cached = createCachedMessageStorage(storage);

  await cached.getAll();
  await cached.getAll();
  await cached.getByNamespace("expenses");
  await cached.getByNamespace("expenses");

  expect(getAll).toHaveBeenCalledTimes(1);
  expect(getByNamespace).toHaveBeenCalledTimes(1);

  await cached.append([message("2")]);
  await cached.getAll();
  await cached.getByNamespace("expenses");

  expect(getAll).toHaveBeenCalledTimes(2);
  expect(getByNamespace).toHaveBeenCalledTimes(2);
});
