export type NoteKind = "note" | "checklist";
export type NoteColor = "default" | "amber" | "sky" | "emerald" | "rose";
export type NoteVisibility = "private" | "public";
export type NoteScopeFilter = "all" | "public" | "private";

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface NoteItem {
  id: string;
  ownerId: string;
  ownerDisplayName: string;
  title: string;
  kind: NoteKind;
  content: string;
  items: ChecklistItem[];
  color: NoteColor;
  visibility: NoteVisibility;
  isPinned: boolean;
  canEdit: boolean;
  canDelete: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CreateNoteInput {
  title?: string;
  kind?: NoteKind;
  content?: string;
  items?: ChecklistItem[];
  color?: NoteColor;
  visibility?: NoteVisibility;
  isPinned?: boolean;
}

export interface UpdateNoteInput {
  id: string;
  title?: string;
  kind?: NoteKind;
  content?: string;
  items?: ChecklistItem[];
  color?: NoteColor;
  visibility?: NoteVisibility;
  isPinned?: boolean;
}
