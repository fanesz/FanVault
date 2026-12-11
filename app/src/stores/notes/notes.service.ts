import type { APIResponse } from "@types";
import { ApiError } from "@stores/shared";
import API from "@stores/shared/api";
import type { CreateNoteInput, NoteItem, NoteScopeFilter, UpdateNoteInput } from "./notes.types";

function unwrap<T>(res: APIResponse<T>, fallback: string): T {
  if (res.data === null || res.data === undefined) {
    throw new ApiError(res.message || fallback, { errors: res.errors, response: res });
  }
  return res.data;
}

class NotesService {
  private readonly api = new API();

  async listNotes(scope: NoteScopeFilter, search: string): Promise<NoteItem[]> {
    const params: Record<string, string> = {
      scope,
    };
    const trimmed = search.trim();
    if (trimmed) {
      params.q = trimmed;
    }
    const res = await this.api.GET<NoteItem[]>("/v1/notes", { params });
    return unwrap(res, "Gagal memuat catatan");
  }

  async createNote(input: CreateNoteInput): Promise<NoteItem> {
    const res = await this.api.POST<NoteItem>("/v1/notes", input);
    return unwrap(res, "Gagal membuat catatan");
  }

  async updateNote(input: UpdateNoteInput): Promise<NoteItem> {
    const { id, ...body } = input;
    const res = await this.api.PATCH<NoteItem>(`/v1/notes/${id}`, body);
    return unwrap(res, "Gagal menyimpan catatan");
  }

  async deleteNote(id: string): Promise<string> {
    await this.api.DELETE(`/v1/notes/${id}`);
    return id;
  }
}

export const notesService = new NotesService();
