import type { ApiService } from "api/api";
import { renderHome } from "components/home";
import type { ConfigService } from "config";
import type { PubSubService } from "pubsub";
import type { ReplicationService } from "replication/replication";
import type { MessageStorageManager } from "storage/messageStorage";

export const app = ({
  global,
  api,
  configService,
  replicationService,
  pubSubService,
  messageStorageManager,
}: {
  global: Window;
  api: ApiService;
  configService: ConfigService;
  replicationService: ReplicationService;
  pubSubService: PubSubService;
  messageStorageManager: MessageStorageManager;
}) => {
  const $container = global.document.getElementById("container");
  const $syncStatusIcon = global.document.getElementById("sync-status-icon");
  const $onlineStatusIcon = global.document.getElementById("online-status-icon");

  if (!$container) return;

  if ($onlineStatusIcon) {
    pubSubService.on("connectionOnline", () => {
      $onlineStatusIcon.style.display = "inline";
    });
    pubSubService.on("connectionOffline", () => {
      $onlineStatusIcon.style.display = "none";
    });
  }
  pubSubService.emit("checkConnection");

  if ($syncStatusIcon) {
    pubSubService.on("replicationStart", () => {
      $syncStatusIcon.style.display = "inline";
    });
    pubSubService.on("replicationStop", () => {
      $syncStatusIcon.style.display = "none";
    });
  }
  void renderHome({ api, configService, $container, replicationService, messageStorageManager }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    $container.textContent = `Could not load application data: ${message}`;
  });
};
