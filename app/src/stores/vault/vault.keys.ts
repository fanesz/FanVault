import type { VaultScope } from "./vault.types";

export const vaultKeys = {
  all: ["vault"] as const,
  contents: (
    scope: VaultScope,
    folderId: string | null,
    q: string,
    uploadedBy?: string | null
  ) => [...vaultKeys.all, "contents", scope, folderId ?? "root", q, uploadedBy ?? ""] as const,
  tree: () => [...vaultKeys.all, "tree"] as const,
  users: () => [...vaultKeys.all, "users"] as const,
  permissions: (folderId: string) => [...vaultKeys.all, "permissions", folderId] as const,
  storage: () => [...vaultKeys.all, "storage"] as const,
};
