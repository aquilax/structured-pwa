import type { Message, Namespace } from "storage/storage";
import type { MessageStorage } from "./messageStorage";

const databaseName = "structured-pwa";
const databaseVersion = 1;
const messageStoreName = "messages";
const namespaceIndexName = "namespace";

const requestResult = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });

const transactionComplete = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction aborted"));
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed"));
  });

export const createIndexedDBMessageStorage = (
  name = databaseName
): Promise<MessageStorage> => {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is not available in this browser"));
  }

  const openRequest = indexedDB.open(name, databaseVersion);
  const databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    openRequest.onupgradeneeded = () => {
      const database = openRequest.result;
      const store = database.objectStoreNames.contains(messageStoreName)
        ? openRequest.transaction?.objectStore(messageStoreName)
        : database.createObjectStore(messageStoreName, { keyPath: "id" });
      if (store && !store.indexNames.contains(namespaceIndexName)) {
        store.createIndex(namespaceIndexName, "meta.ns", { unique: false });
      }
    };
    openRequest.onsuccess = () => {
      openRequest.result.onversionchange = () => openRequest.result.close();
      resolve(openRequest.result);
    };
    openRequest.onerror = () => reject(openRequest.error || new Error("Could not open IndexedDB"));
    openRequest.onblocked = () => reject(new Error("Opening the IndexedDB database was blocked"));
  });

  const withStore = async <T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore, transaction: IDBTransaction) => Promise<T>
  ): Promise<T> => {
    const database = await databasePromise;
    const transaction = database.transaction(messageStoreName, mode);
    const complete = transactionComplete(transaction);
    const result = operation(transaction.objectStore(messageStoreName), transaction);
    const [value] = await Promise.all([result, complete]);
    return value;
  };

  const getAll = () =>
    withStore("readonly", (store) => requestResult(store.getAll() as IDBRequest<Message[]>));

  const getByNamespace = (namespace: Namespace) =>
    withStore("readonly", (store) =>
      requestResult(store.index(namespaceIndexName).getAll(namespace) as IDBRequest<Message[]>)
    );

  const append = (messages: Message[]) => {
    if (messages.length === 0) return Promise.resolve();
    return withStore("readwrite", (store) =>
      new Promise<void>((resolve, reject) => {
        const messagesById = new Map(messages.map((message) => [message.id, message]));
        let pending = messagesById.size;

        for (const message of messagesById.values()) {
          const request = store.get(message.id);
          request.onerror = () => reject(request.error || new Error("Could not check IndexedDB message ID"));
          request.onsuccess = () => {
            if (request.result === undefined) {
              store.add(message);
            }
            pending -= 1;
            if (pending === 0) resolve();
          }
        }
      })
    );
  };

  const replaceAll = (messages: Message[]) =>
    withStore("readwrite", (store) =>
      new Promise<void>((resolve, reject) => {
        const request = store.clear();
        request.onerror = () => reject(request.error || new Error("Could not clear IndexedDB messages"));
        request.onsuccess = () => {
          for (const message of messages) {
            store.put(message);
          }
          resolve();
        };
      })
    );

  const remove = (ids: string[]) =>
    withStore("readwrite", (store) => {
      for (const id of ids) {
        store.delete(id);
      }
      return Promise.resolve();
    });

  return databasePromise.then(() => ({ getAll, getByNamespace, append, replaceAll, remove }));
};
