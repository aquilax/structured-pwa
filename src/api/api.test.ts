import { beforeEach, expect, test, vi } from "vitest";
import { apiService, MessagesState } from "./api";
import { Message } from "storage/storage";
import { StorageAdapter } from "storage/localStorage";
import { PubSubService } from "pubsub";

class MockStorage implements StorageAdapter<MessagesState> {
  constructor(private state: MessagesState) {}

  get() {
    return this.state;
  }

  set(state: MessagesState) {
    this.state = state;
    return state;
  }
}

const makeMessage = (id: string, ns: string, op: Message["meta"]["op"], ts: number): Message => ({
  id,
  meta: { node: "node", ns, op, message_id: "-", ts },
  data: { value: id },
});

const makeApi = (messages: Message[]) => {
  const storage = new MockStorage({ messages });
  const emit = vi.fn();
  const pubSub: PubSubService = {
    emit,
    on: vi.fn(),
    off: vi.fn(),
  };
  return {
    api: apiService("node", storage, pubSub),
    storage,
    emit,
  };
};

beforeEach(() => {
  vi.clearAllMocks();
});

test("getLatestAdditions returns the latest ten user additions and excludes internal messages", () => {
  const messages = Array.from({ length: 12 }, (_, index) =>
    makeMessage(`item-${index}`, "expenses", "ADD", index)
  );
  messages.push(
    makeMessage("home", "namespaceHomeV1", "ADD", 30),
    makeMessage("config", "namespaceConfigV1", "ADD", 31),
    makeMessage("update", "expenses", "UPDATE", 32)
  );
  const { api } = makeApi(messages);

  expect(api.getLatestAdditions().map(({ id }) => id)).toEqual([
    "item-11",
    "item-10",
    "item-9",
    "item-8",
    "item-7",
    "item-6",
    "item-5",
    "item-4",
    "item-3",
    "item-2",
  ]);
});

test("remove deletes the selected local messages and does not trigger replication", async () => {
  const { api, storage, emit } = makeApi([
    makeMessage("expenses.node.1", "expenses", "ADD", 1),
    makeMessage("expenses.node.2", "expenses", "ADD", 2),
    makeMessage("expenses.node.3", "expenses", "ADD", 3),
  ]);

  await api.remove(["expenses.node.1", "expenses.node.2"]);

  expect(storage.get().messages.map(({ id }) => id)).toEqual(["expenses.node.3"]);
  expect(emit).not.toHaveBeenCalled();
});

test("remove resolves without accessing storage when the ID list is empty", async () => {
  const { api, storage } = makeApi([]);
  const set = vi.spyOn(storage, "set");

  await expect(api.remove([])).resolves.toBeUndefined();

  expect(set).not.toHaveBeenCalled();
});
