import type { APIResponse, FilterParams } from "@types";
import { request } from "./client";

export default class API {
  async GET<T>(path: string, params?: FilterParams): Promise<APIResponse<T>> {
    return request<T>({
      method: "GET",
      url: path,
      params: params?.params,
    });
  }

  async POST<T>(path: string, data: unknown): Promise<APIResponse<T>> {
    return request<T>({
      method: "POST",
      url: path,
      data,
    });
  }

  async PUT<T>(path: string, data: unknown): Promise<APIResponse<T>> {
    return request<T>({
      method: "PUT",
      url: path,
      data,
    });
  }

  async PATCH<T>(path: string, data: unknown): Promise<APIResponse<T>> {
    return request<T>({
      method: "PATCH",
      url: path,
      data,
    });
  }

  async DELETE<T>(path: string): Promise<APIResponse<T>> {
    return request<T>({
      method: "DELETE",
      url: path,
    });
  }
}
