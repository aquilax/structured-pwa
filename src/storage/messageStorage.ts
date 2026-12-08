import type { StorageAdapter } from "storage/localStorage";
import type { Message, Namespace } from "storage/storage";
import { createIndexedDBMessageStorage } from "./indexedDB";

export type MessageStorageBackend = "localStorage" | "indexedDB";

export interface MessageStorage {
  getAll(): Promise<Message[]>;
  getByNamespace(namespace: Namespace): Promise<Message[]>;
  append(messages: Message[]): Promise<void>;
  replaceAll(messages: Message[]): Promise<void>;
  remove(ids: string[]): Promise<void>;
}

export type MessageStorageMigrationResult = {
  added: number;
  total: number;
};

export type MessageStorageManager = {
  backend: MessageStorageBackend;
  storage: MessageStorage;
  migrateToOther(): Promise<MessageStorageMigrationResult>;
};

export const createCachedMessageStorage = (storage: MessageStorage): MessageStorage => {
  let allMessagesCache: Promise<Message[]> | undefined;
  const namespaceCaches = new Map<Namespace, Promise<Message[]>>();

  const invalidateAll = () => {
    allMessagesCache = undefined;
    namespaceCaches.clear();
  };

  const getAll = () => {
    if (!allMessagesCache) {
      allMessagesCache = storage.getAll().catch((error) => {
        allMessagesCache = undefined;
        throw error;
      });
    }
    return allMessagesCache;
  };

  const getByNamespace = (namespace: Namespace) => {
    const cached = namespaceCaches.get(namespace);
    if (cached) return cached;

    const result = storage.getByNamespace(namespace).catch((error) => {
      namespaceCaches.delete(namespace);
      throw error;
    });
    namespaceCaches.set(namespace, result);
    return result;
  };

  const append = async (messages: Message[]) => {
    await storage.append(messages);
    invalidateAll();
  };

  const replaceAll = async (messages: Message[]) => {
    await storage.replaceAll(messages);
    invalidateAll();
  };

  const remove = async (ids: string[]) => {
    await storage.remove(ids);
    invalidateAll();
  };

  return { getAll, getByNamespace, append, replaceAll, remove };
};

export const createLocalStorageMessageStorage = (
  adapter: StorageAdapter<{ messages: Message[] }>
): MessageStorage => {
  const getState = () => {
    const state = adapter.get();
    return {
      ...state,
      messages: Array.isArray(state?.messages) ? state.messages : [],
    };
  };

  const getAll = async () => getState().messages;
  const getByNamespace = async (namespace: Namespace) =>
    getState().messages.filter((message) => message.meta?.ns === namespace);

  const append = async (messages: Message[]) => {
    const state = getState();
    const existingIds = new Set(state.messages.map(({ id }) => id));
    const newMessages = messages.filter((message) => {
      if (existingIds.has(message.id)) return false;
      existingIds.add(message.id);
      return true;
    });
    if (newMessages.length > 0) {
      adapter.set({ ...state, messages: [...state.messages, ...newMessages] });
    }
  };

  const replaceAll = async (messages: Message[]) => {
    const state = getState();
    adapter.set({ ...state, messages });
  };

  const remove = async (ids: string[]) => {
    const idsToRemove = new Set(ids);
    const state = getState();
    adapter.set({
      ...state,
      messages: state.messages.filter((message) => !idsToRemove.has(message.id)),
    });
  };

  return { getAll, getByNamespace, append, replaceAll, remove };
};

export const migrateMessageStorage = async (
  source: MessageStorage,
  destination: MessageStorage
): Promise<MessageStorageMigrationResult> => {
  const [sourceMessages, destinationMessages] = await Promise.all([
    source.getAll(),
    destination.getAll(),
  ]);
  const destinationIds = new Set(destinationMessages.map(({ id }) => id));
  const messagesToAdd = sourceMessages.filter((message) => {
    if (destinationIds.has(message.id)) return false;
    destinationIds.add(message.id);
    return true;
  });

  await destination.append(messagesToAdd);
  return { added: messagesToAdd.length, total: sourceMessages.length };
};

export const createMessageStorageManager = async (
  backend: MessageStorageBackend,
  localStorageAdapter: StorageAdapter<{ messages: Message[] }>,
  indexedDBName?: string
): Promise<MessageStorageManager> => {
  const createStorage = (storageBackend: MessageStorageBackend): Promise<MessageStorage> =>
    storageBackend === "localStorage"
      ? Promise.resolve(createLocalStorageMessageStorage(localStorageAdapter))
      : createIndexedDBMessageStorage(indexedDBName);

  const storage = await createStorage(backend);
  const otherBackend = backend === "localStorage" ? "indexedDB" : "localStorage";
  return {
    backend,
    storage,
    migrateToOther: async () => migrateMessageStorage(storage, await createStorage(otherBackend)),
  };
};
