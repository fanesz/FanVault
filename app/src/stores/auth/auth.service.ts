import type { APIResponse } from "@types";
import { ApiError, getRefreshToken } from "@stores/shared";
import API from "@stores/shared/api";
import type { LoginRequest, LoginResponse, RefreshResponse, User } from "./auth.types";

function getResponseData<T>(response: APIResponse<T>, fallbackMessage: string): T {
  if (!response.data) {
    throw new ApiError(response.message || fallbackMessage, {
      errors: response.errors,
      response,
    });
  }
  return response.data;
}

class AuthService {
  private api = new API();

  async loginData(credentials: LoginRequest): Promise<LoginResponse> {
    return getResponseData(
      await this.api.POST<LoginResponse>("/v1/auth/login", credentials),
      "Gagal masuk"
    );
  }

  async getCurrentUser(): Promise<User> {
    return getResponseData(await this.api.GET<User>("/v1/auth/me"), "Gagal memuat akun");
  }

  async refreshData(): Promise<RefreshResponse> {
    const refreshToken = getRefreshToken();
    return getResponseData(
      await this.api.POST<RefreshResponse>("/v1/auth/refresh", { refreshToken }),
      "Sesi berakhir"
    );
  }

  async logoutData(): Promise<null> {
    const refreshToken = getRefreshToken();
    const response = await this.api.POST<null>("/v1/auth/logout", { refreshToken });
    return response.data ?? null;
  }
}

export const authService = new AuthService();
export default AuthService;
