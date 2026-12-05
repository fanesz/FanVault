export interface User {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "user";
}

export interface LoginRequest {
  username: string;
  password: string;
  deviceLabel?: string;
}

export interface LoginResponse {
  user: User;
  accessToken: string;
  refreshToken: string;
}

export interface RefreshResponse {
  accessToken: string;
  refreshToken: string;
}
