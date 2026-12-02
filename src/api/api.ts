import { PubSubService } from "pubsub";
import { StorageAdapter } from "storage/localStorage";
import { EmptyMessageID, Message, MessageData, MessageID, NodeID, newMessageID } from "storage/storage";

export const messagesStorageKey = "STORAGE";


export type MessagesState = {
  messages: Message[];
};

export const defaultMessagesState = {
  messages: [],
};


type Namespace = string;
type HomeElement = {
  namespace: Namespace;
  name: string;
};

export const magicNamespaces: Namespace[] = [
  "namespaceHomeV1",
  "namespaceConfigV1",
];
const [namespaceHome, namespaceConfig] = magicNamespaces;

export interface ApiService {
  getHomeElements(): Promise<HomeElement[]>;
  getNamespaceConfig(namespace: Namespace): Promise<Record<string, any>>;
  getNamespaceData(namespace: Namespace): Promise<Array<Record<string, any>>>;
  getLatestNamespaceData(namespace: Namespace): Promise<Record<string, any> | undefined>;
  getNamespaceConfigNamespaces(): Promise<string[]>;
  getLatestNamespaceConfig(namespace: Namespace): Promise<Record<string, any> | undefined>;
  add(namespace: Namespace, data: any): MessageID;
  getLatestAdditions(): Message[];
  getAllAfter(cursor: MessageID): Message[];
  append(messages: Message[]): MessagesState;
  getAllMessages(): Message[];
  remove(ids: MessageID[]): Promise<void>;
  compactStorage(): { removed: number; total: number };
}

const getSeq = (messages: Message[]) => {
  const next = messages.flatMap(({id}) => {
    const s = id.split(".").pop()
    if (s) {
      return [parseInt(s, 10)];
    }
    return [];
  })
    .sort((a, b) => a - b)
    .pop();

  return next ? next+1 : messages.length
}

export const apiService = (nodeID: NodeID, messageStorage: StorageAdapter<MessagesState>, pubSubService: PubSubService) => {
  const sortMessages = (messages: Message[]): Message[] => {
    return [...messages].sort((a, b) => {
      const tsA = a.meta?.ts || 0;
      const tsB = b.meta?.ts || 0;
      if (tsA !== tsB) return tsA - tsB;
      return a.id.localeCompare(b.id);
    });
  };

  const add = (namespace: Namespace, data: any): MessageID => {
    const state = messageStorage.get();
    const seq = getSeq(state.messages || []);
    const messageId = newMessageID(namespace, nodeID, seq);
    const message: Message = {
      id: messageId,
      meta: {
        node: nodeID,
        ns: namespace,
        op: "ADD",
        message_id: EmptyMessageID,
        ts: new Date().getTime(),
      },
      data: data,
    };
    messageStorage.set({
      ...state,
      messages: sortMessages([...(state.messages || []), message]),
    });
    pubSubService.emit("add");
    return messageId;
  };

  const normalizeMessageData = (data: MessageData): any => {
    const { ts, ...rest } = data || {};
    return rest;
  };

  const getCompactKey = (message: Message): string =>
    JSON.stringify([
      message.meta.ns,
      message.meta.op,
      normalizeMessageData(message.data),
    ]);

  const getAllMessages = (): Message[] => messageStorage.get().messages;

  const getLatestAdditions = (): Message[] =>
    getAllMessages()
      .filter((message) => message.meta?.op === "ADD" && !magicNamespaces.includes(message.meta.ns))
      .sort((a, b) => b.meta.ts - a.meta.ts || b.id.localeCompare(a.id))
      .slice(0, 10);

  const compactStorage = (): { removed: number; total: number } => {
    const state = messageStorage.get();
    const messages = state.messages || [];
    const cutoff = Date.now() - 1000 * 60 * 60 * 24 * 14;
    const olderMessages = messages.filter((m) => m.meta.ts < cutoff);
    const newerMessages = messages.filter((m) => m.meta.ts >= cutoff);
    const compacted = new Map<string, Message>();

    [...olderMessages]
      .sort((a, b) => b.meta.ts - a.meta.ts)
      .forEach((message) => {
        const key = getCompactKey(message);
        if (!compacted.has(key)) {
          compacted.set(key, message);
        }
      });

    const compactedMessages = sortMessages([...newerMessages, ...compacted.values()]);

    messageStorage.set({
      ...state,
      messages: compactedMessages,
    });

    return {
      removed: messages.length - compactedMessages.length,
      total: compactedMessages.length,
    };
  };

  const getAllAfter = (cursor: MessageID): Message[] => {
    const all = getAllMessages();
    if (!cursor || cursor === EmptyMessageID) {
      return all;
    }
    const i = all.findIndex((m) => m.id === cursor);
    if (i !== -1) {
      return all.slice(i + 1);
    }
    return all;
  };

  const append = (messages: Message[]): MessagesState => {
    const state = messageStorage.get();
    const existingIds = new Set((state.messages || []).map((m) => m.id));
    const toAdd = messages.filter((m) => !existingIds.has(m.id));
    if (toAdd.length === 0) {
      return state;
    }
    const newMessages = sortMessages([...(state.messages || []), ...toAdd]);
    return messageStorage.set({
      ...state,
      messages: newMessages,
    });
  };

  const getHomeElements = async (): Promise<HomeElement[]> => {
    const record = (await getNamespaceData(namespaceHome)).pop();
    return record?.config || [{ namespace: "$config", name: "Config" }];
  };

  const getNamespaceConfig = async (namespace: Namespace) => {
    return getNamespaceData(namespaceConfig).then(
      (data) =>
        data.filter((c) => c.namespace === namespace).pop() || {
          namespace: namespace,
          config: [],
        }
    );
  };

  const getNamespaceData = async (namespace: Namespace): Promise<Array<Record<string, any>>> => {
    const data = await getAllMessages();
    return data.filter((m) => m.meta.ns === namespace).map((m) => m.data);
  };

  const getLatestNamespaceData = async (namespace: Namespace): Promise<Record<string, any> | undefined> => {
    const data = await getNamespaceData(namespace);
    return data.pop();
  };

  const getNamespaceConfigNamespaces = async (): Promise<string[]> => {
    const namespaces = (await getNamespaceData(namespaceConfig))
      .map((record) => record?.namespace)
      .filter((namespace): namespace is string => typeof namespace === "string" && namespace.length > 0);
    return [...new Set(namespaces)];
  };

  const getLatestNamespaceConfig = async (namespace: Namespace): Promise<Record<string, any> | undefined> => {
    const data = await getNamespaceData(namespaceConfig);
    return data.filter((record) => record?.namespace === namespace).pop();
  };

  const remove = async (ids: MessageID[]): Promise<void> => {
    if (ids.length === 0) return;
    const state = messageStorage.get();
    const idsToRemove = new Set(ids);
    messageStorage.set({
      ...state,
      messages: (state.messages || []).filter((m) => !idsToRemove.has(m.id)),
    });
  };

  return {
    getHomeElements,
    getNamespaceConfig,
    getNamespaceData,
    getLatestNamespaceData,
    getNamespaceConfigNamespaces,
    getLatestNamespaceConfig,
    add,
    getLatestAdditions,
    getAllMessages,
    getAllAfter,
    append,
    remove,
    compactStorage,
  };
};