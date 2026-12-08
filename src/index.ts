import {
  ReplicationState,
  defaultReplicationState,
  getReplicationService,
  replicationStorageKey,
} from "replication/replication";
import { app } from "./app";
import { ConfigState, configStorageKey, getConfigService } from "config";
import { localStorageAdapter, withCache } from "storage/localStorage";
import { createCachedMessageStorage, createMessageStorageManager } from "storage/messageStorage";
import { MessagesState, apiService, defaultMessagesState, messagesStorageKey } from "api/api";
import { getPubSubService } from "pubsub";
import { getConnectionService } from "connection";

let recoveryConfig: ConfigState | undefined;
let recoveryConfigService: ReturnType<typeof getConfigService> | undefined;

const start = async () => {
  const pubSubService = getPubSubService();
  const connectionService = getConnectionService({pubSubService});
  const messagesStorageAdapter = withCache(
    localStorageAdapter<MessagesState>(messagesStorageKey, defaultMessagesState)
  );
  const configStorage = localStorageAdapter<ConfigState>(configStorageKey, {});
  const replicationStorage = localStorageAdapter<ReplicationState>(replicationStorageKey, defaultReplicationState);

  const configService = getConfigService(configStorage);
  const config = configService.get();
  recoveryConfig = config;
  recoveryConfigService = configService;

  const messageStorageManager = await createMessageStorageManager(
    config.messageStorageBackend,
    messagesStorageAdapter
  );
  const cachedMessageStorage = createCachedMessageStorage(messageStorageManager.storage);
  const api = apiService(config.NodeID, cachedMessageStorage, pubSubService);
  const replicationService = getReplicationService({ api, configService, replicationStorage, connectionService, pubSubService});

  app({ global: window, api, configService, replicationService, pubSubService, messageStorageManager });
};

window.addEventListener("load", () => {
  void start().catch((error: unknown) => {
    console.error("Could not initialize the application", error);
    const container = document.getElementById("container");
    if (container) {
      container.textContent = `Could not initialize storage: ${error instanceof Error ? error.message : String(error)}`;
      if (recoveryConfig?.messageStorageBackend === "indexedDB" && recoveryConfigService) {
        const fallbackConfig = recoveryConfig;
        const fallbackConfigService = recoveryConfigService;
        const fallbackButton = document.createElement("button");
        fallbackButton.type = "button";
        fallbackButton.textContent = "Switch back to localStorage";
        fallbackButton.addEventListener("click", () => {
          try {
            fallbackConfigService.save({ ...fallbackConfig, messageStorageBackend: "localStorage" });
            window.location.reload();
          } catch (saveError) {
            container.textContent = `Could not switch storage: ${saveError instanceof Error ? saveError.message : String(saveError)}`;
          }
        });
        container.appendChild(fallbackButton);
      }
    }
  });
});
