import type { ContextEntityType } from "@/types/context";

/**
 * Where each linked item lives, so a link leads to the original. List pages
 * give each card an id of `<type>-<uuid>`; the browser scrolls to it and
 * :target highlights it.
 */
export function contextItemHref(projectId: string, type: ContextEntityType, id: string): string {
  const base = `/projects/${projectId}`;
  switch (type) {
    case "decision":
      return `${base}/decisions#decision-${id}`;
    case "source":
      return `${base}/knowledge#source-${id}`;
    case "memory":
      return `${base}/memory#memory-${id}`;
    case "phase":
      return `${base}/roadmap#phase-${id}`;
    case "task":
      return `${base}/work?openTask=${id}`;
    case "file":
      return `${base}/files`;
    case "project":
      return `/projects/${id}`;
  }
}
