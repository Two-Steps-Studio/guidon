import type { ContextEntityType, RelationType } from "@/types/context";

export const ENTITY_TYPE_OPTIONS: ContextEntityType[] = [
  "task",
  "decision",
  "phase",
  "source",
  "file",
  "memory",
  "project",
];

export const RELATION_TYPE_OPTIONS: RelationType[] = [
  "depends_on",
  "blocks",
  "implements",
  "references",
  "decided_by",
  "based_on",
  "related_to",
  "contradicts",
  "supersedes",
  "part_of",
  "contains",
];
