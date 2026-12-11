-- FanVault v8: Family Notes & Checklist (To-do List)

CREATE TABLE IF NOT EXISTS notes (
    id          TEXT PRIMARY KEY,
    owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL DEFAULT '',
    kind        TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'checklist')),
    content     TEXT NOT NULL DEFAULT '',
    items_json  TEXT NOT NULL DEFAULT '[]',
    color       TEXT NOT NULL DEFAULT 'default' CHECK (color IN ('default', 'amber', 'sky', 'emerald', 'rose')),
    visibility  TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
    is_pinned   INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notes_owner ON notes (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_visibility ON notes (visibility, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_pinned ON notes (is_pinned DESC, updated_at DESC);
