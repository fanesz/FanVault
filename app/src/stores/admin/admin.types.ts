export interface AdminUserItem {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "user";
  isActive: number;
  createdAt: number;
}

export interface CreateUserRequest {
  username: string;
  displayName: string;
  password?: string;
  role?: "admin" | "user";
}

export interface CreateUserResponse {
  user: AdminUserItem;
  generatedPassword: string;
}

export interface ResetPasswordResponse {
  id: string;
  generatedPassword: string;
}
