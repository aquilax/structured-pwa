"use strict";
(() => {
  // src/storage/storage.ts
  var EmptyMessageID = "-";
  var newMessageID = (namespace, nodeID, counter) => `${namespace}.${nodeID}.${counter}`;

  // src/utils.ts
  var getLocaleDateTime = (d) => {
    return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, -5);
  };
  var run = (cb) => cb();
  var dom = (tag, attributes = {}, ...children) => {
    const element = document.createElement(tag);
    for (const attribute in attributes) {
      if (attributes.hasOwnProperty(attribute)) {
        element.setAttribute(attribute, attributes[attribute]);
      }
    }
    if (children) {
      const fragment = run(() => {
        const fragment2 = document.createDocumentFragment();
        children.forEach((child) => {
          if (typeof child === "string") {
            fragment2.appendChild(document.createTextNode(child));
          } else {
            fragment2.appendChild(child);
          }
        });
        return fragment2;
      });
      element.appendChild(fragment);
    }
    return element;
  };
  var debounce = (cb, wait) => {
    let h;
    const callable = (...args) => {
      clearTimeout(h);
      h = setTimeout(() => cb(...args), wait);
    };
    return callable;
  };

  // src/replication/replication.ts
  var debounceTimeout = 6e4;
  var replicationStorageKey = "REPLICATION";
  var defaultReplicationState = {
    targets: {}
  };
  var parseResponse = (body) => {
    if (!body || typeof body !== "object" || !Array.isArray(body.messages)) {
      throw new Error("Replication response must contain a messages array");
    }
    if (body.cursor !== void 0 && typeof body.cursor !== "string") {
      throw new Error("Replication response cursor must be a string");
    }
    return {
      cursor: body.cursor,
      messages: body.messages
    };
  };
  var getReplicationService = ({
    api,
    replicationStorage,
    configService,
    connectionService,
    pubSubService
  }) => {
    const emptyTargetState = () => ({
      cursor: EmptyMessageID,
      lastUpdate: 0
    });
    const loadState = () => {
      const config = configService.get();
      const loadedState = replicationStorage.get();
      const loadedTargets = loadedState?.targets || {};
      const targets = config.targets.reduce((result, target, index) => {
        const targetState = loadedTargets[target.id];
        if (targetState) {
          result[target.id] = {
            cursor: targetState.cursor || EmptyMessageID,
            lastUpdate: targetState.lastUpdate || 0
          };
        } else if (index === 0 && loadedState?.cursor !== void 0) {
          result[target.id] = {
            cursor: loadedState.cursor,
            lastUpdate: loadedState.lastUpdate || 0
          };
        } else {
          result[target.id] = emptyTargetState();
        }
        return result;
      }, {});
      const state = { targets };
      replicationStorage.set(state);
      return state;
    };
    const saveState = (state) => replicationStorage.set(state);
    const getLastUpdate = () => Math.max(0, ...Object.values(loadState().targets).map(({ lastUpdate }) => lastUpdate));
    let inFlight;
    let pendingReplicate = false;
    let autoReplicationTimer;
    const replicateTarget = async (target, state) => {
      const messages = await api.getAllAfter(state.cursor);
      const body = { cursor: state.cursor, messages };
      console.log("REPLICATION >>>", target.url, body);
      const response = await fetch(target.url, {
        method: "POST",
        cache: "no-cache",
        headers: {
          "Content-Type": "application/json",
          "X-NodeID": configService.get().NodeID,
          Authorization: `Bearer ${target.apiKey}`
        },
        body: JSON.stringify(body)
      });
      if (!response.ok) {
        throw new Error(`Replication sync failed for ${target.url}`);
      }
      const responseBody = parseResponse(await response.json());
      console.log("REPLICATION <<<", target.url, responseBody);
      if (responseBody.messages) {
        await api.append(responseBody.messages);
      }
      const currentState = loadState();
      const responseCursor = responseBody.cursor && responseBody.cursor !== EmptyMessageID ? responseBody.cursor : state.cursor;
      saveState({
        ...currentState,
        targets: {
          ...currentState.targets,
          [target.id]: {
            lastUpdate: (/* @__PURE__ */ new Date()).getTime(),
            cursor: responseCursor
          }
        }
      });
    };
    const syncTargets = async () => {
      if (!connectionService.isOnline()) {
        return Promise.reject("offline");
      }
      const config = configService.get();
      const state = loadState();
      pubSubService.emit("replicationStart", true);
      const targets = config.targets.filter((target) => target.enabled && target.url.trim().length > 0);
      await Promise.all(
        targets.map(
          (target) => replicateTarget(target, state.targets[target.id] || emptyTargetState()).catch(console.error)
        )
      );
      pubSubService.emit("replicationStop", true);
    };
    const replicate = () => {
      if (inFlight) {
        pendingReplicate = true;
        return inFlight;
      }
      pendingReplicate = false;
      inFlight = syncTargets().finally(() => {
        inFlight = void 0;
        if (pendingReplicate) {
          pendingReplicate = false;
          replicate();
        } else if (configService.get().AutoReplication) {
          autoReplicationTimer = setTimeout(() => {
            autoReplicationTimer = void 0;
            replicate();
          }, configService.get().ReplicationInterval);
        }
      });
      return inFlight;
    };
    const autoReplication = configService.get().AutoReplication;
    if (autoReplication) {
      autoReplicationTimer = setTimeout(() => {
        autoReplicationTimer = void 0;
        replicate();
      }, configService.get().ReplicationInterval);
    }
    pubSubService.on("add", debounce(() => replicate(), debounceTimeout));
    if (autoReplication) {
      pubSubService.on("connectionOnline", () => {
        void replicate().catch(() => void 0);
      });
    }
    return {
      replicate,
      getLastUpdate
    };
  };

  // src/components/namespace.ts
  var getDefaultValue = (type) => {
    if (type === "datetime-local") {
      return getLocaleDateTime(/* @__PURE__ */ new Date());
    }
    if (type === "number") {
      return 1;
    }
    return "";
  };
  var formatValue = (type, value) => {
    if (type === "datetime-local") {
      return value.replace("T", " ");
    }
    return value;
  };
  var renderNamespace = async ({
    name,
    namespace,
    api,
    $container,
    id = (/* @__PURE__ */ new Date()).getTime().toString()
  }) => {
    const autofocus = `.quick-entry`;
    const $templateNamespace = document.getElementById("template-namespace");
    const $clone = document.importNode($templateNamespace.content, true);
    const $form = $clone.querySelector("form");
    const $fieldset = $clone.querySelector("form>fieldset");
    const $thead = $clone.querySelector("thead");
    const $tbody = $clone.querySelector("tbody");
    const $status = $clone.querySelector(".namespace-status");
    const $heading = $clone.querySelector(".heading");
    const $dataLists = $clone.querySelector(".data-lists");
    const $closeButton = $clone.querySelector(".close-card");
    const listenerController = new AbortController();
    if ($heading) {
      $heading.innerText = name;
    }
    if (!$fieldset) {
      return;
    }
    const onQuickEntry = (value) => {
      if (!value) {
        return;
      }
      const fields = Array.from(
        $fieldset.querySelectorAll('input:not([type="datetime-local"])')
      );
      const [_skip, $f1, $f2, $f3] = fields;
      const el = value.split(" ");
      if (fields.length > 3 && el.length > 2) {
        $f3.value = el.pop() || "";
        $f2.value = el.pop() || "";
        $f1.value = el.join(" ");
        return;
      }
      const last = el.length > 1 ? el.pop() : null;
      const rest = el.join(" ");
      $f1.value = rest;
      if (last) {
        $f2.value = last;
      }
    };
    const close = () => {
      listenerController.abort();
      const card = $closeButton?.closest(".card");
      if (card) {
        card.remove();
      }
    };
    $fieldset.addEventListener("input", (e) => {
      const target = e.target;
      if (target && target.classList.contains("quick-entry")) {
        onQuickEntry(target.value);
      }
    }, { signal: listenerController.signal });
    $fieldset.addEventListener("keyup", (e) => {
      if (e.key === "Escape") {
        close();
      }
    }, { signal: listenerController.signal });
    $closeButton?.addEventListener("click", (e) => {
      close();
    }, { signal: listenerController.signal });
    $form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if ($form && namespace) {
        const formData = new FormData($form);
        const data2 = Object.fromEntries(formData);
        console.table(data2);
        try {
          await api.add(namespace, data2);
          const [namespaceConfig2, namespaceData] = await Promise.all([
            api.getNamespaceConfig(namespace),
            api.getNamespaceData(namespace)
          ]);
          render(namespaceConfig2.config, namespaceData);
          if ($status) $status.textContent = "";
        } catch (error) {
          if ($status) {
            $status.textContent = `Could not save entry: ${error instanceof Error ? error.message : String(error)}`;
          }
        }
      }
    }, { signal: listenerController.signal });
    $tbody?.addEventListener("click", (e) => {
      if (e.target && e.target.tagName === "TD") {
        const textContent = e.target.textContent;
        Array.from($tbody.getElementsByTagName("td")).forEach(($td) => {
          if ($td.textContent === textContent) {
            $td.classList.add("highlight");
          } else {
            $td.classList.remove("highlight");
          }
        });
      }
    }, { signal: listenerController.signal });
    const getDataListOptions = (name2, data2) => Array.from(new Set(data2.filter((i) => i).map((i) => i[name2].trim())));
    const render = (config2, data2) => {
      const quickEntryFields = config2.filter((c) => !["datetime-local"].includes(c.type)).map((c) => c.name);
      const quickEntryDataList = dom(
        "datalist",
        {
          id: `dl-quick-entry-${id}`
        },
        ...Array.from(
          new Set(
            data2.reverse().map(
              (row) => quickEntryFields.map((name2) => row[name2]).filter((v) => v).join(" ")
            )
          )
        ).map((o) => dom("option", {}, o))
      );
      const dataLists = config2.filter((c) => ["text", "string"].includes(c.type)).map((c) => ({
        name: c.name,
        options: getDataListOptions(c.name, data2)
      })).filter((dl) => dl.options.length > 0).map(
        (dl) => dom(
          "datalist",
          {
            id: `dl-${dl.name}-${id}`
          },
          ...dl.options.map((o) => dom("option", {}, o))
        )
      );
      $dataLists?.replaceChildren(quickEntryDataList, ...dataLists);
      const formContent = config2.map(
        (cel) => dom(
          "div",
          {},
          dom("label", { for: `cel-name-${id}` }, cel.name),
          dom("input", {
            id: `cel-name-${id}`,
            type: cel.type,
            name: cel.name,
            ...cel.type != "datetime-local" ? { list: `dl-${cel.name}-${id}` } : {},
            value: getDefaultValue(cel.type),
            autocapitalize: "none",
            ...cel.required ? { required: "required" } : {}
          })
        )
      );
      const quickEntry = dom(
        "div",
        {},
        dom("input", {
          class: "quick-entry",
          list: `dl-quick-entry-${id}`,
          type: "text",
          placeholder: "quick entry",
          autocapitalize: "none"
        })
      );
      $fieldset?.replaceChildren(quickEntry, ...formContent);
      const theadContent = config2.map((cel) => dom("th", {}, cel.name));
      $thead?.replaceChildren(dom("th", {}, ""), ...theadContent);
      const today = (/* @__PURE__ */ new Date()).toISOString().substring(0, 10);
      const checkbox = (n) => dom("td", {}, dom("input", { type: "checkbox" }), ` ${n.toString().padStart(2, "0")}`);
      const tbodyContent = data2.sort((r1, r2) => r1.ts.localeCompare(r2.ts)).reverse().slice(0, 30).map((row, index) => {
        const tds = config2.map((c) => {
          return dom("td", {}, `${formatValue(c.type, row[c.name])}`);
        });
        const isToday = row.ts && row.ts.toString().substring(0, 10) === today;
        return dom(
          "tr",
          {
            ...isToday ? {} : { class: "older" }
          },
          checkbox(index + 1),
          ...tds
        );
      });
      $tbody?.replaceChildren(...tbodyContent);
      $form?.querySelector(autofocus)?.focus();
    };
    const { config } = await api.getNamespaceConfig(namespace);
    const data = await api.getNamespaceData(namespace);
    render(config, data);
    $container.prepend($clone);
    $form?.querySelector(autofocus)?.focus();
  };

  // src/api/api.ts
  var messagesStorageKey = "STORAGE";
  var defaultMessagesState = {
    messages: []
  };
  var magicNamespaces = [
    "namespaceHomeV1",
    "namespaceConfigV1"
  ];
  var [namespaceHome, namespaceConfig] = magicNamespaces;
  var getSeq = (messages) => {
    const next = messages.reduce((largest, { id }) => {
      const s = id.split(".").pop();
      if (!s) return largest;
      const seq = parseInt(s, 10);
      return Number.isNaN(seq) ? largest : Math.max(largest, seq);
    }, -1);
    return next >= 0 ? next + 1 : messages.length;
  };
  var apiService = (nodeID, messageStorage, pubSubService) => {
    const sortMessages = (messages) => {
      return [...messages].sort((a, b) => {
        const tsA = a.meta?.ts || 0;
        const tsB = b.meta?.ts || 0;
        if (tsA !== tsB) return tsA - tsB;
        return a.id.localeCompare(b.id);
      });
    };
    const add = async (namespace, data) => {
      const messages = await getAllMessages();
      const seq = getSeq(messages);
      const messageId = newMessageID(namespace, nodeID, seq);
      const message = {
        id: messageId,
        meta: {
          node: nodeID,
          ns: namespace,
          op: "ADD",
          message_id: EmptyMessageID,
          ts: (/* @__PURE__ */ new Date()).getTime()
        },
        data
      };
      await messageStorage.append([message]);
      pubSubService.emit("add");
      return messageId;
    };
    const normalizeMessageData = (data) => {
      const { ts, ...rest } = data || {};
      return rest;
    };
    const getCompactKey = (message) => JSON.stringify([
      message.meta.ns,
      message.meta.op,
      normalizeMessageData(message.data)
    ]);
    const getAllMessages = async () => sortMessages(await messageStorage.getAll());
    const getLatestAdditions = async () => {
      const latest = [];
      const messages = await getAllMessages();
      for (let i = messages.length - 1; i >= 0 && latest.length < 10; i--) {
        const message = messages[i];
        if (message.meta?.op === "ADD" && !magicNamespaces.includes(message.meta.ns)) {
          latest.push(message);
        }
      }
      return latest;
    };
    const compactStorage = async () => {
      const messages = await getAllMessages();
      const cutoff = Date.now() - 1e3 * 60 * 60 * 24 * 14;
      const olderMessages = messages.filter((m) => m.meta.ts < cutoff);
      const newerMessages = messages.filter((m) => m.meta.ts >= cutoff);
      const compacted = /* @__PURE__ */ new Map();
      [...olderMessages].sort((a, b) => b.meta.ts - a.meta.ts).forEach((message) => {
        const key = getCompactKey(message);
        if (!compacted.has(key)) {
          compacted.set(key, message);
        }
      });
      const compactedMessages = sortMessages([...newerMessages, ...compacted.values()]);
      await messageStorage.replaceAll(compactedMessages);
      return {
        removed: messages.length - compactedMessages.length,
        total: compactedMessages.length
      };
    };
    const getAllAfter = async (cursor) => {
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
    const append = async (messages) => {
      await messageStorage.append(messages);
      return { messages: await getAllMessages() };
    };
    const getHomeElements = async () => {
      const record = (await getNamespaceData(namespaceHome)).pop();
      return record?.config || [{ namespace: "$config", name: "Config" }];
    };
    const getNamespaceConfig = async (namespace) => {
      return getNamespaceData(namespaceConfig).then(
        (data) => data.filter((c) => c.namespace === namespace).pop() || {
          namespace,
          config: []
        }
      );
    };
    const getNamespaceData = async (namespace) => {
      const data = sortMessages(await messageStorage.getByNamespace(namespace));
      return data.map((m) => m.data);
    };
    const getLatestNamespaceData = async (namespace) => {
      const data = await getNamespaceData(namespace);
      return data.pop();
    };
    const getNamespaceConfigNamespaces = async () => {
      const namespaces = (await getNamespaceData(namespaceConfig)).map((record) => record?.namespace).filter((namespace) => typeof namespace === "string" && namespace.length > 0);
      return [...new Set(namespaces)];
    };
    const getLatestNamespaceConfig = async (namespace) => {
      const data = await getNamespaceData(namespaceConfig);
      return data.filter((record) => record?.namespace === namespace).pop();
    };
    const remove = async (ids) => {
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
      compactStorage
    };
  };

  // src/components/deleteRecent.ts
  var renderDeleteRecent = ({
    api,
    $container
  }) => {
    const $template = document.getElementById("template-delete-recent");
    const $clone = document.importNode($template.content, true);
    const $list = $clone.querySelector(".recent-items");
    const $status = $clone.querySelector(".delete-status");
    const $closeButton = $clone.querySelector(".close-card");
    $closeButton?.addEventListener("click", () => {
      $closeButton.closest(".card")?.remove();
    });
    const renderItems = async () => {
      if (!$list) return;
      try {
        const items = await api.getLatestAdditions();
        if (items.length === 0) {
          $list.replaceChildren(dom("p", {}, "No recent additions."));
          return;
        }
        $list.replaceChildren(
          ...items.map((item) => {
            const $deleteButton = dom("button", { type: "button", class: "delete-item" }, "delete");
            $deleteButton.addEventListener("click", async () => {
              if (!window.confirm("Delete this item from this device?")) {
                return;
              }
              try {
                await api.remove([item.id]);
                if ($status) $status.textContent = "";
                await renderItems();
              } catch (error) {
                if ($status) {
                  $status.textContent = `Could not delete item: ${error instanceof Error ? error.message : String(error)}`;
                }
              }
            });
            return dom(
              "article",
              { class: "recent-item" },
              dom("header", {}, dom("strong", {}, item.meta.ns), dom("time", {}, new Date(item.meta.ts).toLocaleString())),
              dom("pre", {}, JSON.stringify(item.data, null, 2) ?? String(item.data)),
              $deleteButton
            );
          })
        );
      } catch (error) {
        if ($status) {
          $status.textContent = `Could not load recent items: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    };
    void renderItems();
    $container.prepend($clone);
  };

  // src/components/config.ts
  var renderConfig = ({
    configService,
    api,
    replicationService,
    messageStorageManager,
    $container
  }) => {
    const $templateConfig = document.getElementById("template-config");
    const $clone = document.importNode($templateConfig.content, true);
    const $form = $clone.querySelector("form");
    const $formRaw = $clone.querySelector("#form-raw");
    const $namespaceInput = $clone.querySelector('input[name="namespace"]');
    const $rawMessage = $clone.querySelector('textarea[name="rawMessage"]');
    const $magicNamespaces = $clone.querySelector("#magic-namespaces");
    const $loadRawButton = $clone.querySelector(".load-raw");
    const $syncFields = $clone.querySelector(".sync-container");
    const $storageFields = $clone.querySelector(".storage-container");
    const $closeButton = $clone.querySelector(".close-card");
    const $compactButton = $clone.querySelector(".compact-storage");
    const $compactStatus = $clone.querySelector(".compact-status");
    const $migrationButton = $clone.querySelector(".migrate-storage");
    const $storageStatus = $clone.querySelector(".storage-status");
    const $syncStatus = $clone.querySelector(".sync-status");
    if ($migrationButton) {
      const destination = messageStorageManager.backend === "localStorage" ? "IndexedDB" : "localStorage";
      $migrationButton.textContent = `Migrate to ${destination}`;
    }
    const $syncNowButton = $clone.querySelector(".sync-now");
    const $deleteRecentButton = $clone.querySelector(".delete-recent");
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
    const setNamespaceOptions = (namespaces) => {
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
        ...namespaces.map((namespace) => `${magicNamespaces[1]}.${namespace}`)
      ]);
    }).catch((error) => {
      if ($storageStatus) {
        $storageStatus.textContent = `Could not load namespaces: ${error instanceof Error ? error.message : String(error)}`;
      }
    });
    $loadRawButton?.addEventListener("click", async () => {
      const selectedNamespace = $namespaceInput?.value.trim();
      if (!selectedNamespace || !$rawMessage) return;
      try {
        const [namespace, configNamespace] = selectedNamespace.split(`${magicNamespaces[1]}.`);
        const data = configNamespace === void 0 ? await api.getLatestNamespaceData(selectedNamespace) : await api.getLatestNamespaceConfig(configNamespace);
        if (data !== void 0) {
          if ($namespaceInput && configNamespace !== void 0) {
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
      }).catch((error) => {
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
      }).catch((error) => {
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
      }).catch((error) => {
        if ($syncStatus) {
          $syncStatus.textContent = `Could not sync: ${error instanceof Error ? error.message : String(error)}`;
        }
      });
    }, { signal: listenerController.signal });
    const readTargets = () => [...$syncFields.querySelectorAll(".replication-target")].map((row) => ({
      id: row.dataset.targetId || `target-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      url: row.querySelector(".target-url")?.value.trim() || "",
      apiKey: row.querySelector(".target-api-key")?.value || "",
      enabled: row.querySelector(".target-enabled")?.checked === true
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
          messageStorageBackend: data.messageStorageBackend === "indexedDB" ? "indexedDB" : "localStorage"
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
          void api.add(namespace.toString(), message).catch((error) => {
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
    }, { signal: listenerController.signal });
    const render = (config, lastUpdate) => {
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
              value: target.url
            })
          ),
          dom(
            "label",
            {},
            "API key",
            dom("input", {
              class: "target-api-key",
              type: "text",
              value: target.apiKey
            })
          ),
          dom(
            "label",
            { class: "target-enabled-label" },
            dom("input", {
              class: "target-enabled",
              type: "checkbox",
              ...target.enabled ? { checked: "checked" } : {}
            }),
            "Enabled"
          ),
          dom("button", { type: "button", class: "remove-target" }, "remove")
        );
        $row.querySelector(".remove-target")?.addEventListener("click", () => {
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
          enabled: true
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
            disabled: "disabled"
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
            value: config.ReplicationInterval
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
            ...config.AutoReplication ? { checked: "checked" } : {}
          })
        ),
        dom("em", {}, `Version: ${"2c53331"}`),
        dom("em", {}, `Last update: ${new Date(lastUpdate).toLocaleString("sv", { timeZoneName: "short" })}`)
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
              ...config.messageStorageBackend === "localStorage" ? { selected: "selected" } : {}
            }, "localStorage"),
            dom("option", {
              value: "indexedDB",
              ...config.messageStorageBackend === "indexedDB" ? { selected: "selected" } : {}
            }, "IndexedDB")
          )
        ),
        dom("em", {}, "Changing the active backend does not copy data. Copy messages before switching if needed.")
      ].map((f) => dom("div", {}, f));
      $syncFields.replaceChildren(...syncFields);
      $storageFields.replaceChildren(...storageFields);
    };
    render(configService.get(), replicationService.getLastUpdate());
    $container.prepend($clone);
  };

  // src/components/home.ts
  var renderHome = async ({
    api,
    replicationService,
    configService,
    messageStorageManager,
    $container
  }) => {
    const $templateHome = document.getElementById("template-home");
    const $clone = document.importNode($templateHome.content, true);
    const $homeContainer = $clone.querySelector(".home-container");
    const elements = await api.getHomeElements();
    $homeContainer?.addEventListener("click", (e) => {
      const target = e.target;
      if (!target) return;
      if (target.matches(".button.home")) {
        e.preventDefault();
        const namespace = target.dataset["namespace"];
        const name = target.dataset["name"];
        if (namespace && name) {
          if (namespace === "$config") {
            renderConfig({
              configService,
              api,
              replicationService,
              messageStorageManager,
              $container
            });
          } else {
            void renderNamespace({
              name,
              namespace,
              api,
              $container
            }).catch((error) => {
              const message = error instanceof Error ? error.message : String(error);
              $container.prepend(dom("p", { role: "status" }, `Could not load namespace: ${message}`));
            });
          }
        }
      }
    });
    run(
      () => (
        // populate buttons
        elements.map((el) => {
          const button = dom(
            "button",
            {
              ["data-namespace"]: el.namespace,
              ["data-name"]: el.name,
              class: "button home"
            },
            el.name
          );
          return button;
        }).forEach((b) => $homeContainer?.appendChild(b))
      )
    );
    $container.prepend($clone);
  };

  // src/app.ts
  var app = ({
    global,
    api,
    configService,
    replicationService,
    pubSubService,
    messageStorageManager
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
    void renderHome({ api, configService, $container, replicationService, messageStorageManager }).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      $container.textContent = `Could not load application data: ${message}`;
    });
  };

  // src/config.ts
  var configStorageKey = "CONFIG";
  var getNodeID = () => `nd-${Math.ceil((/* @__PURE__ */ new Date()).getTime()).toString(36).toUpperCase()}`;
  var newTargetID = () => `target-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  var normalizeTarget = (target, index) => ({
    id: typeof target.id === "string" && target.id.length > 0 ? target.id : `${newTargetID()}-${index}`,
    url: typeof target.url === "string" ? target.url : "",
    apiKey: typeof target.apiKey === "string" ? target.apiKey : "",
    enabled: target.enabled !== false
  });
  var normalizeConfig = (loadedConfig) => {
    const legacyTarget = loadedConfig && (loadedConfig.ReplicationURL || loadedConfig.APIKey) ? [{
      id: newTargetID(),
      url: loadedConfig.ReplicationURL || "",
      apiKey: loadedConfig.APIKey || "",
      enabled: Boolean(loadedConfig.ReplicationURL)
    }] : [];
    const targets = Array.isArray(loadedConfig?.targets) ? loadedConfig.targets.map(normalizeTarget) : legacyTarget;
    return {
      NodeID: loadedConfig?.NodeID || getNodeID(),
      targets,
      ReplicationInterval: typeof loadedConfig?.ReplicationInterval === "number" ? loadedConfig.ReplicationInterval : 6e4,
      AutoReplication: loadedConfig?.AutoReplication === true,
      messageStorageBackend: loadedConfig?.messageStorageBackend === "indexedDB" ? "indexedDB" : "localStorage"
    };
  };
  var getConfigService = (configStorage) => {
    const save = (c) => configStorage.set(c);
    const get = () => {
      const loadedConfig = configStorage.get();
      const config = normalizeConfig(loadedConfig);
      const isNormalized = Boolean(
        loadedConfig && Array.isArray(loadedConfig.targets) && !loadedConfig.ReplicationURL && !loadedConfig.APIKey && loadedConfig.NodeID && loadedConfig.ReplicationInterval !== void 0 && loadedConfig.AutoReplication !== void 0 && (loadedConfig.messageStorageBackend === "localStorage" || loadedConfig.messageStorageBackend === "indexedDB")
      );
      return isNormalized ? config : save(config);
    };
    return {
      get,
      save
    };
  };

  // src/storage/localStorage.ts
  var localStorageAdapter = (storageKey, def = {}) => {
    const get = () => JSON.parse(localStorage.getItem(storageKey) || "null") || def;
    const set = (data) => {
      localStorage.setItem(storageKey, JSON.stringify(data));
      return data;
    };
    return {
      get,
      set
    };
  };
  var withCache = (f) => {
    let cache;
    let hasCache = false;
    const get = () => {
      if (!hasCache) {
        cache = f.get();
        hasCache = true;
      }
      return cache;
    };
    const set = (data) => {
      const result = f.set(data);
      cache = result;
      hasCache = true;
      return result;
    };
    return {
      get,
      set
    };
  };

  // src/storage/indexedDB.ts
  var databaseName = "structured-pwa";
  var databaseVersion = 1;
  var messageStoreName = "messages";
  var namespaceIndexName = "namespace";
  var requestResult = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });
  var transactionComplete = (transaction) => new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction aborted"));
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed"));
  });
  var createIndexedDBMessageStorage = (name = databaseName) => {
    if (typeof indexedDB === "undefined") {
      return Promise.reject(new Error("IndexedDB is not available in this browser"));
    }
    const openRequest = indexedDB.open(name, databaseVersion);
    const databasePromise = new Promise((resolve, reject) => {
      openRequest.onupgradeneeded = () => {
        const database = openRequest.result;
        const store = database.objectStoreNames.contains(messageStoreName) ? openRequest.transaction?.objectStore(messageStoreName) : database.createObjectStore(messageStoreName, { keyPath: "id" });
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
    const withStore = async (mode, operation) => {
      const database = await databasePromise;
      const transaction = database.transaction(messageStoreName, mode);
      const complete = transactionComplete(transaction);
      const result = operation(transaction.objectStore(messageStoreName), transaction);
      const [value] = await Promise.all([result, complete]);
      return value;
    };
    const getAll = () => withStore("readonly", (store) => requestResult(store.getAll()));
    const getByNamespace = (namespace) => withStore(
      "readonly",
      (store) => requestResult(store.index(namespaceIndexName).getAll(namespace))
    );
    const append = (messages) => {
      if (messages.length === 0) return Promise.resolve();
      return withStore(
        "readwrite",
        (store) => new Promise((resolve, reject) => {
          const messagesById = new Map(messages.map((message) => [message.id, message]));
          let pending = messagesById.size;
          for (const message of messagesById.values()) {
            const request = store.get(message.id);
            request.onerror = () => reject(request.error || new Error("Could not check IndexedDB message ID"));
            request.onsuccess = () => {
              if (request.result === void 0) {
                store.add(message);
              }
              pending -= 1;
              if (pending === 0) resolve();
            };
          }
        })
      );
    };
    const replaceAll = (messages) => withStore(
      "readwrite",
      (store) => new Promise((resolve, reject) => {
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
    const remove = (ids) => withStore("readwrite", (store) => {
      for (const id of ids) {
        store.delete(id);
      }
      return Promise.resolve();
    });
    return databasePromise.then(() => ({ getAll, getByNamespace, append, replaceAll, remove }));
  };

  // src/storage/messageStorage.ts
  var createCachedMessageStorage = (storage) => {
    let allMessagesCache;
    const namespaceCaches = /* @__PURE__ */ new Map();
    const invalidateAll = () => {
      allMessagesCache = void 0;
      namespaceCaches.clear();
    };
    const getAll = () => {
      if (!allMessagesCache) {
        allMessagesCache = storage.getAll().catch((error) => {
          allMessagesCache = void 0;
          throw error;
        });
      }
      return allMessagesCache;
    };
    const getByNamespace = (namespace) => {
      const cached = namespaceCaches.get(namespace);
      if (cached) return cached;
      const result = storage.getByNamespace(namespace).catch((error) => {
        namespaceCaches.delete(namespace);
        throw error;
      });
      namespaceCaches.set(namespace, result);
      return result;
    };
    const append = async (messages) => {
      await storage.append(messages);
      invalidateAll();
    };
    const replaceAll = async (messages) => {
      await storage.replaceAll(messages);
      invalidateAll();
    };
    const remove = async (ids) => {
      await storage.remove(ids);
      invalidateAll();
    };
    return { getAll, getByNamespace, append, replaceAll, remove };
  };
  var createLocalStorageMessageStorage = (adapter) => {
    const getState = () => {
      const state = adapter.get();
      return {
        ...state,
        messages: Array.isArray(state?.messages) ? state.messages : []
      };
    };
    const getAll = async () => getState().messages;
    const getByNamespace = async (namespace) => getState().messages.filter((message) => message.meta?.ns === namespace);
    const append = async (messages) => {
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
    const replaceAll = async (messages) => {
      const state = getState();
      adapter.set({ ...state, messages });
    };
    const remove = async (ids) => {
      const idsToRemove = new Set(ids);
      const state = getState();
      adapter.set({
        ...state,
        messages: state.messages.filter((message) => !idsToRemove.has(message.id))
      });
    };
    return { getAll, getByNamespace, append, replaceAll, remove };
  };
  var migrateMessageStorage = async (source, destination) => {
    const [sourceMessages, destinationMessages] = await Promise.all([
      source.getAll(),
      destination.getAll()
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
  var createMessageStorageManager = async (backend, localStorageAdapter2, indexedDBName) => {
    const createStorage = (storageBackend) => storageBackend === "localStorage" ? Promise.resolve(createLocalStorageMessageStorage(localStorageAdapter2)) : createIndexedDBMessageStorage(indexedDBName);
    const storage = await createStorage(backend);
    const otherBackend = backend === "localStorage" ? "indexedDB" : "localStorage";
    return {
      backend,
      storage,
      migrateToOther: async () => migrateMessageStorage(storage, await createStorage(otherBackend))
    };
  };

  // src/pubsub.ts
  var getPubSubService = () => {
    let subscriptions = [];
    const emit = (hook, ...args) => subscriptions.forEach((s) => s.hook == hook && s.cb(...args));
    const on = (hook, cb) => subscriptions.push({ hook, cb });
    const off = (hook, cb) => {
      subscriptions = subscriptions.filter((s) => s.hook !== hook || s.cb !== cb);
    };
    return {
      on,
      off,
      emit
    };
  };

  // src/connection.ts
  var getConnectionService = ({ pubSubService }) => {
    const isOnline = () => navigator.onLine;
    pubSubService.on("checkConnection", () => {
      pubSubService.emit(isOnline() ? "connectionOnline" : "connectionOffline");
    });
    window.addEventListener("offline", (e) => {
      pubSubService.emit("connectionOffline");
    });
    window.addEventListener("online", (e) => {
      pubSubService.emit("connectionOnline");
    });
    return {
      isOnline
    };
  };

  // src/index.ts
  var recoveryConfig;
  var recoveryConfigService;
  var start = async () => {
    const pubSubService = getPubSubService();
    const connectionService = getConnectionService({ pubSubService });
    const messagesStorageAdapter = withCache(
      localStorageAdapter(messagesStorageKey, defaultMessagesState)
    );
    const configStorage = localStorageAdapter(configStorageKey, {});
    const replicationStorage = localStorageAdapter(replicationStorageKey, defaultReplicationState);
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
    const replicationService = getReplicationService({ api, configService, replicationStorage, connectionService, pubSubService });
    app({ global: window, api, configService, replicationService, pubSubService, messageStorageManager });
  };
  window.addEventListener("load", () => {
    void start().catch((error) => {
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
})();
