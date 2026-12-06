import type { ApiService } from "api/api";
import { dom } from "utils";

export const renderDeleteRecent = ({
  api,
  $container,
}: {
  api: ApiService;
  $container: HTMLElement;
}) => {
  const $template = document.getElementById("template-delete-recent") as HTMLTemplateElement;
  const $clone = document.importNode($template.content, true);
  const $list = $clone.querySelector<HTMLElement>(".recent-items");
  const $status = $clone.querySelector<HTMLElement>(".delete-status");
  const $closeButton = $clone.querySelector<HTMLButtonElement>(".close-card");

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
