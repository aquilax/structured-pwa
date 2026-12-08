import type { ApiService } from "api/api";
import type { Namespace } from "storage/storage";
import { dom, getLocaleDateTime, run } from "utils";

type FieldType = "datetime-local" | "number" | "text";

const getDefaultValue = (type: FieldType) => {
  if (type === "datetime-local") {
    return getLocaleDateTime(new Date());
  }
  if (type === "number") {
    return 1;
  }
  return "";
};

const formatValue = (type: FieldType, value: any) => {
  if (type === "datetime-local") {
    return value.replace("T", " ");
  }
  return value;
};

export const renderNamespace = async ({
  name,
  namespace,
  api,
  $container,
  id = new Date().getTime().toString(),
}: {
  name: string;
  namespace: Namespace;
  api: ApiService;
  $container: HTMLElement;
  id?: string;
}) => {
  const autofocus = `.quick-entry`;
  const $templateNamespace = document.getElementById("template-namespace") as HTMLTemplateElement;
  const $clone = document.importNode($templateNamespace.content, true);
  const $form = $clone.querySelector<HTMLFormElement>("form");
  const $fieldset = $clone.querySelector<HTMLElement>("form>fieldset");
  const $thead = $clone.querySelector<HTMLElement>("thead");
  const $tbody = $clone.querySelector<HTMLElement>("tbody");
  const $status = $clone.querySelector<HTMLElement>(".namespace-status");
  const $heading = $clone.querySelector<HTMLHeadElement>(".heading");
  const $dataLists = $clone.querySelector<HTMLHeadElement>(".data-lists");
  const $closeButton = $clone.querySelector<HTMLHeadElement>(".close-card");
  const listenerController = new AbortController();

  if ($heading) {
    $heading.innerText = name;
  }

  if (!$fieldset) {
    return;
  }

  const onQuickEntry = (value: string) => {
    if (!value) {
      return;
    }
    const fields = Array.from(
      $fieldset.querySelectorAll<HTMLInputElement>('input:not([type="datetime-local"])')
    );
    const [_skip, $f1, $f2, $f3] = fields;
    const el = value.split(" ");
    if (fields.length > 3 && el.length > 2) {
      // handle 3 element field
      $f3.value = el.pop() || '';
      $f2.value = el.pop() || '';
      $f1.value = el.join(" ")
      return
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
  }

  $fieldset.addEventListener("input", (e) => {
    const target = e.target as HTMLInputElement;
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
    // add record button
    e.preventDefault();
    if ($form && namespace) {
      const formData = new FormData($form);
      const data = Object.fromEntries(formData);
      console.table(data);
      try {
        await api.add(namespace, data);
        const [namespaceConfig, namespaceData] = await Promise.all([
          api.getNamespaceConfig(namespace),
          api.getNamespaceData(namespace),
        ]);
        render(namespaceConfig.config, namespaceData);
        if ($status) $status.textContent = "";
      } catch (error) {
        if ($status) {
          $status.textContent = `Could not save entry: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    }
  }, { signal: listenerController.signal });
  $tbody?.addEventListener("click", (e) => {
    if (e.target && (e.target as HTMLElement).tagName === 'TD') {
      const textContent = (e.target as HTMLElement).textContent;
      Array.from($tbody.getElementsByTagName('td')).forEach($td => {
        if ($td.textContent === textContent) {
          $td.classList.add('highlight');
        } else {
          $td.classList.remove('highlight');
        }
      })
    }
  }, { signal: listenerController.signal })

  const getDataListOptions = (name: string, data: any[]) =>
    Array.from(new Set(data.filter((i) => i).map((i) => i[name].trim())));

  const render = (config: any[], data: any[]) => {
    const quickEntryFields = config.filter((c) => !["datetime-local"].includes(c.type)).map((c) => c.name);

    const quickEntryDataList = dom(
      "datalist",
      {
        id: `dl-quick-entry-${id}`,
      },
      ...Array.from(
        new Set(
          data.reverse().map((row) =>
            quickEntryFields
              .map((name) => row[name])
              .filter((v) => v)
              .join(" ")
          )
        )
      ).map((o) => dom("option", {}, o))
    );

    const dataLists = config
      .filter((c) => ["text", "string"].includes(c.type))
      .map((c) => ({
        name: c.name,
        options: getDataListOptions(c.name, data),
      }))
      .filter((dl) => dl.options.length > 0)
      .map((dl) =>
        dom(
          "datalist",
          {
            id: `dl-${dl.name}-${id}`,
          },
          ...dl.options.map((o) => dom("option", {}, o))
        )
      );
    $dataLists?.replaceChildren(quickEntryDataList, ...dataLists);

    const formContent = config.map((cel) =>
      dom(
        "div",
        {},
        dom("label", { for: `cel-name-${id}` }, cel.name),
        dom("input", {
          id: `cel-name-${id}`,
          type: cel.type,
          name: cel.name,
          ...(cel.type != 'datetime-local' ? {list: `dl-${cel.name}-${id}`} : {}),
          value: getDefaultValue(cel.type),
          autocapitalize: "none",
          ...(cel.required ? { required: "required" } : {}),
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
        autocapitalize: "none",
      })
    );
    // populate form
    $fieldset?.replaceChildren(quickEntry, ...formContent);

    const theadContent = config.map((cel) => dom("th", {}, cel.name));
    // populate thead
    $thead?.replaceChildren(dom("th", {}, ''), ...theadContent);

    const today = new Date().toISOString().substring(0, 10);
    const checkbox = (n:number) => dom("td", {}, dom("input", {type: "checkbox"}), ` ${n.toString().padStart(2, '0')}`)

    const tbodyContent = data
      .sort((r1, r2) => r1.ts.localeCompare(r2.ts))
      .reverse()
      .slice(0, 30)
      .map((row, index) => {
        const tds = config.map((c) => {
          return dom("td", {}, `${formatValue(c.type, row[c.name])}`);
        });
        const isToday = row.ts && row.ts.toString().substring(0, 10) === today;
        return dom(
          "tr",
          {
            ...(isToday ? {} : { class: "older" }),
          },
          checkbox(index+1), ...tds
        );
      });
    // populate tbody
    $tbody?.replaceChildren(...tbodyContent);
    $form?.querySelector<HTMLInputElement>(autofocus)?.focus();
  };

  const { config } = await api.getNamespaceConfig(namespace);
  const data = await api.getNamespaceData(namespace);

  render(config, data);

  $container.prepend($clone);
  $form?.querySelector<HTMLInputElement>(autofocus)?.focus();
};
