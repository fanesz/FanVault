import type { APIResponse } from "@types";
import { ApiError } from "@stores/shared";
import API from "@stores/shared/api";
import type {
  AdminUserItem,
  CreateUserRequest,
  CreateUserResponse,
  ResetPasswordResponse,
  TrashActionInput,
  TrashActionResult,
  TrashListResponse,
} from "./admin.types";

function unwrap<T>(res: APIResponse<T>, fallback: string): T {
  if (res.data === null || res.data === undefined) {
    throw new ApiError(res.message || fallback, { errors: res.errors, response: res });
  }
  return res.data;
}

class AdminService {
  private api = new API();

  async listUsers(): Promise<AdminUserItem[]> {
    return unwrap(
      await this.api.GET<AdminUserItem[]>("/v1/admin/users"),
      "Gagal memuat daftar pengguna"
    );
  }

  async createUser(payload: CreateUserRequest): Promise<CreateUserResponse> {
    return unwrap(
      await this.api.POST<CreateUserResponse>("/v1/admin/users", payload),
      "Gagal membuat pengguna"
    );
  }

  async resetPassword(userId: string, password?: string): Promise<ResetPasswordResponse> {
    return unwrap(
      await this.api.PATCH<ResetPasswordResponse>(`/v1/admin/users/${userId}/password`, {
        password,
      }),
      "Gagal mereset kata sandi"
    );
  }

  async deleteUser(userId: string): Promise<void> {
    await this.api.DELETE<null>(`/v1/admin/users/${userId}`);
  }

  async listTrash(): Promise<TrashListResponse> {
    return unwrap(
      await this.api.GET<TrashListResponse>("/v1/admin/trash"),
      "Gagal memuat kotak sampah"
    );
  }

  async restoreTrash(payload: TrashActionInput): Promise<TrashActionResult> {
    return unwrap(
      await this.api.POST<TrashActionResult>("/v1/admin/trash/restore", payload),
      "Gagal memulihkan item"
    );
  }

  async purgeTrash(payload: TrashActionInput): Promise<TrashActionResult> {
    return unwrap(
      await this.api.POST<TrashActionResult>("/v1/admin/trash/purge", payload),
      "Gagal menghapus permanen"
    );
  }

  async emptyTrash(): Promise<TrashActionResult> {
    return unwrap(
      await this.api.DELETE<TrashActionResult>("/v1/admin/trash/empty"),
      "Gagal mengosongkan kotak sampah"
    );
  }
}

export const adminService = new AdminService();
