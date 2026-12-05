import type { APIResponse } from "@types";
import { ApiError } from "@stores/shared";
import API from "@stores/shared/api";
import type {
  AdminUserItem,
  CreateUserRequest,
  CreateUserResponse,
  ResetPasswordResponse,
} from "./admin.types";

function unwrap<T>(res: APIResponse<T>, fallback: string): T {
  if (!res.data) {
    throw new ApiError(res.message || fallback, { errors: res.errors, response: res });
  }
  return res.data;
}

class AdminService {
  private api = new API();

  async listUsers(): Promise<AdminUserItem[]> {
    return unwrap(await this.api.GET<AdminUserItem[]>("/v1/admin/users"), "Gagal memuat daftar pengguna");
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
}

export const adminService = new AdminService();
