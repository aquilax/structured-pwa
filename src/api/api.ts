import type { PubSubService } from "pubsub";
import type { MessageStorage } from "storage/messageStorage";
import { EmptyMessageID, newMessageID } from "storage/storage";
import type { Message, MessageData, MessageID, NodeID } from "storage/storage";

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
  add(namespace: Namespace, data: any): Promise<MessageID>;
  getLatestAdditions(): Promise<Message[]>;
  getAllAfter(cursor: MessageID): Promise<Message[]>;
  append(messages: Message[]): Promise<MessagesState>;
  getAllMessages(): Promise<Message[]>;
  remove(ids: MessageID[]): Promise<void>;
  compactStorage(): Promise<{ removed: number; total: number }>;
}

const getSeq = (messages: Message[]) => {
  const next = messages.reduce((largest, {id}) => {
    const s = id.split(".").pop()
    if (!s) return largest;
    const seq = parseInt(s, 10);
    return Number.isNaN(seq) ? largest : Math.max(largest, seq);
  }, -1);

  return next >= 0 ? next + 1 : messages.length
}

export const apiService = (nodeID: NodeID, messageStorage: MessageStorage, pubSubService: PubSubService) => {
  const sortMessages = (messages: Message[]): Message[] => {
    return [...messages].sort((a, b) => {
      const tsA = a.meta?.ts || 0;
      const tsB = b.meta?.ts || 0;
      if (tsA !== tsB) return tsA - tsB;
      return a.id.localeCompare(b.id);
    });
  };

  const add = async (namespace: Namespace, data: any): Promise<MessageID> => {
    const messages = await getAllMessages();
    const seq = getSeq(messages);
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
    await messageStorage.append([message]);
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

  const getAllMessages = async (): Promise<Message[]> =>
    sortMessages(await messageStorage.getAll());

  const getLatestAdditions = async (): Promise<Message[]> => {
    const latest: Message[] = [];
    const messages = await getAllMessages();
    for (let i = messages.length - 1; i >= 0 && latest.length < 10; i--) {
      const message = messages[i];
      if (message.meta?.op === "ADD" && !magicNamespaces.includes(message.meta.ns)) {
        latest.push(message);
      }
    }
    return latest;
  };

  const compactStorage = async (): Promise<{ removed: number; total: number }> => {
    const messages = await getAllMessages();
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

    await messageStorage.replaceAll(compactedMessages);

    return {
      removed: messages.length - compactedMessages.length,
      total: compactedMessages.length,
    };
  };

  const getAllAfter = async (cursor: MessageID): Promise<Message[]> => {
    const all = await getAllMessages();
    if (!cursor || cursor === EmptyMessageID) {
      return all;
    }
    const i = all.findIndex((m) => m.id === cursor);
    if (i !== -1) {
      return all.slice(i + 1);
    }
    return all;
  };

  const append = async (messages: Message[]): Promise<MessagesState> => {
    await messageStorage.append(messages);
    return { messages: await getAllMessages() };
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
    const data = sortMessages(await messageStorage.getByNamespace(namespace));
    return data.map((m) => m.data);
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
    await messageStorage.remove(ids);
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