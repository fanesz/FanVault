import useSWR, { unstable_serialize, useSWRConfig } from "swr";
import type { ApiError } from "@stores/shared";
import useSWRMutation from "swr/mutation";
import { notesKeys } from "./notes.keys";
import { notesService } from "./notes.service";
import type {
  CreateNoteInput,
  NoteItem,
  NoteScopeFilter,
  UpdateNoteInput,
} from "./notes.types";

const ALL_SCOPES: readonly NoteScopeFilter[] = ["all", "public", "private"];
const PRIMARY_SERIALIZED_KEYS = new Map<NoteScopeFilter, string>(
  ALL_SCOPES.map((s) => [s, unstable_serialize(notesKeys.list(s, ""))])
);
const PRIMARY_KEY_SET = new Set(PRIMARY_SERIALIZED_KEYS.values());

function sortNotes(list: NoteItem[]): NoteItem[] {
  return [...list].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

function matchesScope(note: NoteItem, scope: NoteScopeFilter): boolean {
  if (scope === "all") return true;
  return note.visibility === scope;
}

export function useNotes(scope: NoteScopeFilter, search: string) {
  return useSWR<NoteItem[], ApiError>(
    notesKeys.list(scope, search),
    () => notesService.listNotes(scope, search),
    {
      keepPreviousData: Boolean(search),
      revalidateIfStale: true,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 1_500,
    }
  );
}

export function useRevalidateNotes() {
  const { mutate } = useSWRConfig();
  return () => mutate((key) => Array.isArray(key) && key[0] === "notes");
}

function syncCachedNoteLists(
  cache: ReturnType<typeof useSWRConfig>["cache"],
  mutate: ReturnType<typeof useSWRConfig>["mutate"],
  updater: (current: NoteItem[], scope: NoteScopeFilter) => NoteItem[]
) {
  // Update ONLY primary scope tabs that already have loaded data in SWR cache
  for (const s of ALL_SCOPES) {
    const serialized = PRIMARY_SERIALIZED_KEYS.get(s)!;
    const cached = cache.get(serialized) as { data?: NoteItem[] } | undefined;
    if (Array.isArray(cached?.data)) {
      const next = updater(cached.data, s);
      void mutate(notesKeys.list(s, ""), next, { revalidate: false });
    }
  }

  // Revalidate any active non-empty search queries, and evict stale unmounted search entries
  void mutate(
    (key) =>
      Array.isArray(key) &&
      key[0] === "notes" &&
      key[1] === "list" &&
      !PRIMARY_KEY_SET.has(unstable_serialize(key))
  );
}

export function useCreateNoteMutation() {
  const { cache, mutate } = useSWRConfig();
  return useSWRMutation<NoteItem, ApiError, string, CreateNoteInput>(
    "notes/create",
    (_k, { arg }) => notesService.createNote(arg),
    {
      onSuccess: (created) => {
        syncCachedNoteLists(cache, mutate, (current, scope) => {
          const without = current.filter((n) => n.id !== created.id);
          if (!matchesScope(created, scope)) return without;
          return sortNotes([created, ...without]);
        });
      },
    }
  );
}

export function useUpdateNoteMutation() {
  const { cache, mutate } = useSWRConfig();
  return useSWRMutation<NoteItem, ApiError, string, UpdateNoteInput>(
    "notes/update",
    (_k, { arg }) => notesService.updateNote(arg),
    {
      onSuccess: (updated) => {
        syncCachedNoteLists(cache, mutate, (current, scope) => {
          const without = current.filter((n) => n.id !== updated.id);
          if (!matchesScope(updated, scope)) return without;
          return sortNotes([updated, ...without]);
        });
      },
    }
  );
}

export function useDeleteNoteMutation() {
  const { cache, mutate } = useSWRConfig();
  return useSWRMutation<string, ApiError, string, string>(
    "notes/delete",
    (_k, { arg }) => notesService.deleteNote(arg),
    {
      onSuccess: (deletedId) => {
        syncCachedNoteLists(cache, mutate, (current) =>
          current.filter((n) => n.id !== deletedId)
        );
      },
    }
  );
}
