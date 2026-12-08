import { ApiService, magicNamespaces } from "api/api";
import type { ConfigState, ConfigService } from "config";
import type { ReplicationService } from "replication/replication";
import type { MessageStorageManager } from "storage/messageStorage";
import { dom } from "utils";
import { renderDeleteRecent } from "./deleteRecent";

declare const __GIT_HASH__: string;

export const renderConfig = ({
  configService,
  api,
  replicationService,
  messageStorageManager,
  $container,
}: {
  configService: ConfigService;
  api: ApiService;
  replicationService: ReplicationService;
  messageStorageManager: MessageStorageManager;
  $container: HTMLElement;
}) => {
  const $templateConfig = document.getElementById("template-config") as HTMLTemplateElement;
  const $clone = document.importNode($templateConfig.content, true);
  const $form = $clone.querySelector<HTMLFormElement>("form");
  const $formRaw = $clone.querySelector<HTMLFormElement>("#form-raw");
  const $namespaceInput = $clone.querySelector<HTMLInputElement>('input[name="namespace"]');
  const $rawMessage = $clone.querySelector<HTMLTextAreaElement>('textarea[name="rawMessage"]');
  const $magicNamespaces = $clone.querySelector<HTMLDataListElement>("#magic-namespaces");
  const $loadRawButton = $clone.querySelector<HTMLButtonElement>(".load-raw");
  const $syncFields = $clone.querySelector<HTMLElement>(".sync-container");
  const $storageFields = $clone.querySelector<HTMLElement>(".storage-container");
  const $closeButton = $clone.querySelector<HTMLHeadElement>(".close-card");
  const $compactButton = $clone.querySelector<HTMLButtonElement>(".compact-storage");
  const $compactStatus = $clone.querySelector<HTMLSpanElement>(".compact-status");
  const $migrationButton = $clone.querySelector<HTMLButtonElement>(".migrate-storage");
  const $storageStatus = $clone.querySelector<HTMLSpanElement>(".storage-status");
  const $syncStatus = $clone.querySelector<HTMLSpanElement>(".sync-status");
  if ($migrationButton) {
    const destination = messageStorageManager.backend === "localStorage" ? "IndexedDB" : "localStorage";
    $migrationButton.textContent = `Migrate to ${destination}`;
  }
  const $syncNowButton = $clone.querySelector<HTMLButtonElement>(".sync-now");
  const $deleteRecentButton = $clone.querySelector<HTMLButtonElement>(".delete-recent");
  const listenerController = new AbortController();

  $deleteRecentButton?.addEventListener("click", () => {
    renderDeleteRecent({ api, $container });
  }, { signal: listenerController.signal });

  $closeButton?.addEventListener("click", (e) => {
    listenerController.abort();
    const card = $closeButton?.closest(".card");
    if (card) {
      card.remove();
    }
  }, { signal: listenerController.signal });

  if (!$syncFields || !$storageFields) return;

  const setNamespaceOptions = (namespaces: string[]) => {
    $magicNamespaces?.replaceChildren(
      ...namespaces.map((namespace) => {
      const option = document.createElement("option");
      option.value = namespace;
      return option;
      })
    );
  };

  setNamespaceOptions(magicNamespaces);
  api.getNamespaceConfigNamespaces().then((namespaces) => {
    setNamespaceOptions([
      ...magicNamespaces,
      ...namespaces.map((namespace) => `${magicNamespaces[1]}.${namespace}`),
    ]);
  }).catch((error: unknown) => {
    if ($storageStatus) {
      $storageStatus.textContent = `Could not load namespaces: ${error instanceof Error ? error.message : String(error)}`;
    }
  });

  $loadRawButton?.addEventListener("click", async () => {
    const selectedNamespace = $namespaceInput?.value.trim();
    if (!selectedNamespace || !$rawMessage) return;

    try {
      const [namespace, configNamespace] = selectedNamespace.split(`${magicNamespaces[1]}.`);
      const data = configNamespace === undefined
        ? await api.getLatestNamespaceData(selectedNamespace)
        : await api.getLatestNamespaceConfig(configNamespace);
      if (data !== undefined) {
        if ($namespaceInput && configNamespace !== undefined) {
          $namespaceInput.value = magicNamespaces[1];
        }
        $rawMessage.value = JSON.stringify(data, null, 2);
      }
    } catch (error) {
      if ($storageStatus) {
        $storageStatus.textContent = `Could not load message: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  }, { signal: listenerController.signal });

  $compactButton?.addEventListener("click", (e) => {
    e.preventDefault();
    void api.compactStorage().then(({ removed, total }) => {
      if ($compactStatus) {
        $compactStatus.textContent = `Compaction complete. ${removed} duplicate old message${removed === 1 ? "" : "s"} removed. ${total} messages stored.`;
      }
    }).catch((error: unknown) => {
      if ($compactStatus) {
        $compactStatus.textContent = `Could not compact storage: ${error instanceof Error ? error.message : String(error)}`;
      }
    });
  }, { signal: listenerController.signal });

  $migrationButton?.addEventListener("click", () => {
    $migrationButton.disabled = true;
    if ($storageStatus) $storageStatus.textContent = "Copying messages...";
    void messageStorageManager.migrateToOther().then(({ added, total }) => {
      if ($storageStatus) {
        $storageStatus.textContent = `Copied ${total} messages; ${added} new messages added. Source data was retained.`;
      }
    }).catch((error: unknown) => {
      if ($storageStatus) {
        $storageStatus.textContent = `Could not copy messages: ${error instanceof Error ? error.message : String(error)}`;
      }
    }).finally(() => {
      $migrationButton.disabled = false;
    });
  }, { signal: listenerController.signal });

  $syncNowButton?.addEventListener("click", (e) => {
    e.preventDefault();
    replicationService.replicate().then(() => {
      render(configService.get(), replicationService.getLastUpdate());
    }).catch((error: unknown) => {
      if ($syncStatus) {
        $syncStatus.textContent = `Could not sync: ${error instanceof Error ? error.message : String(error)}`;
      }
    });
  }, { signal: listenerController.signal });

  const readTargets = () => [...$syncFields.querySelectorAll<HTMLElement>(".replication-target")].map((row) => ({
    id: row.dataset.targetId || `target-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    url: row.querySelector<HTMLInputElement>(".target-url")?.value.trim() || "",
    apiKey: row.querySelector<HTMLInputElement>(".target-api-key")?.value || "",
    enabled: row.querySelector<HTMLInputElement>(".target-enabled")?.checked === true,
  }));

  $form?.addEventListener("submit", (e) => {
    e.preventDefault();
    const formData = new FormData($form);
    const data = Object.fromEntries(formData);
    console.table(data);
    try {
      const currentConfig = configService.get();
      const config = configService.save({
        ...currentConfig,
        targets: readTargets(),
        ReplicationInterval: parseInt(data.ReplicationInterval.toString(), 10),
        AutoReplication: (data.AutoReplication || "false") === "true",
        messageStorageBackend: data.messageStorageBackend === "indexedDB" ? "indexedDB" : "localStorage",
      });
      if (config.messageStorageBackend !== messageStorageManager.backend) {
        window.location.reload();
        return;
      }
      render(config, replicationService.getLastUpdate());
    } catch (error) {
      if ($storageStatus) {
        $storageStatus.textContent = `Could not save settings: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  }, { signal: listenerController.signal });

  $formRaw?.addEventListener("submit", (e) => {
    e.preventDefault();
    const formData = new FormData($formRaw);
    const data = Object.fromEntries(formData);
    console.table(data);
    const { namespace, rawMessage } = data;
    try {
      const message = JSON.parse(rawMessage.toString());
      if (api && namespace && message) {
        void api.add(namespace.toString(), message).catch((error: unknown) => {
          if ($storageStatus) {
            $storageStatus.textContent = `Could not add message: ${error instanceof Error ? error.message : String(error)}`;
          }
        });
      }
    } catch (error) {
      if ($storageStatus) {
        $storageStatus.textContent = `Could not parse message: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  }, { signal: listenerController.signal })

  const render = (config: ConfigState, lastUpdate: number) => {
    const targetRows = config.targets.map((target) => {
      const $row = dom(
        "div",
        { class: "replication-target", "data-target-id": target.id },
        dom(
          "label",
          {},
          "URL",
          dom("input", {
            class: "target-url",
            type: "url",
            value: target.url,
          })
        ),
        dom(
          "label",
          {},
          "API key",
          dom("input", {
            class: "target-api-key",
            type: "text",
            value: target.apiKey,
          })
        ),
        dom(
          "label",
          { class: "target-enabled-label" },
          dom("input", {
            class: "target-enabled",
            type: "checkbox",
            ...(target.enabled ? { checked: "checked" } : {}),
          }),
          "Enabled"
        ),
        dom("button", { type: "button", class: "remove-target" }, "remove")
      );
      $row.querySelector<HTMLButtonElement>(".remove-target")?.addEventListener("click", () => {
        $row.remove();
      }, { signal: listenerController.signal });
      return $row;
    });
    const $addTargetButton = dom("button", { type: "button", class: "add-target" }, "add target");
    $addTargetButton.addEventListener("click", () => {
      const target = {
        id: `target-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        url: "",
        apiKey: "",
        enabled: true,
      };
      config.targets = [...readTargets(), target];
      render(config, lastUpdate);
    }, { signal: listenerController.signal });

    const syncFields = [
      dom(
        "label",
        {},
        "NodeID",
        dom("input", {
          type: "text",
          value: config.NodeID,
          disabled: "disabled",
        })
      ),

      dom(
        "div",
        { class: "replication-targets" },
        ...targetRows
      ),
      $addTargetButton,
      dom(
        "label",
        {},
        "ReplicationInterval",
        dom("input", {
          name: "ReplicationInterval",
          type: "number",
          value: config.ReplicationInterval,
        })
      ),

      dom(
        "label",
        {},
        "AutoReplication",
        dom("input", {
          name: "AutoReplication",
          type: "checkbox",
          value: "true",
          ...(config.AutoReplication ? { checked: "checked" } : {}),
        })
      ),
      dom("em", {}, `Version: ${__GIT_HASH__}`),
      dom("em", {}, `Last update: ${new Date(lastUpdate).toLocaleString("sv", { timeZoneName: "short" })}`),
    ].map((f) => dom("div", {}, f));
    const storageFields = [
      dom(
        "label",
        {},
        "Message storage",
        dom(
          "select",
          { name: "messageStorageBackend" },
          dom("option", {
            value: "localStorage",
            ...(config.messageStorageBackend === "localStorage" ? { selected: "selected" } : {}),
          }, "localStorage"),
          dom("option", {
            value: "indexedDB",
            ...(config.messageStorageBackend === "indexedDB" ? { selected: "selected" } : {}),
          }, "IndexedDB")
        )
      ),
      dom("em", {}, "Changing the active backend does not copy data. Copy messages before switching if needed."),
    ].map((f) => dom("div", {}, f));
    $syncFields.replaceChildren(...syncFields);
    $storageFields.replaceChildren(...storageFields);
  };
  render(configService.get(), replicationService.getLastUpdate());
  $container.prepend($clone);
};
