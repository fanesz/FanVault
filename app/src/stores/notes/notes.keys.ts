import type { NoteScopeFilter } from "./notes.types";

export const notesKeys = {
  all: ["notes"] as const,
  list: (scope: NoteScopeFilter, search: string) => ["notes", "list", scope, search] as const,
};
