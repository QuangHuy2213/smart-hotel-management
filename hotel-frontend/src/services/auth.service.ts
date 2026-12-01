import axios from 'axios';

import http from '../api/http';

import type {
  AuthUser,
  LoginRequest,
  LoginResponse,
} from '../types/auth.types';

export interface RegisterRequest {
  fullName: string;
  email: string;
  password: string;
  phone?: string;
}

export async function loginRequest(
  credentials: LoginRequest,
): Promise<LoginResponse> {
  const response =
    await http.post<LoginResponse>(
      '/auth/login',
      credentials,
    );

  return response.data;
}

export async function registerRequest(
  data: RegisterRequest,
): Promise<LoginResponse> {
  const response =
    await http.post<LoginResponse>(
      '/auth/register',
      data,
    );

  return response.data;
}

export function getApiErrorMessage(
  error: unknown,
): string {
  if (axios.isAxiosError(error)) {
    const message =
      error.response?.data?.message;

    if (Array.isArray(message)) {
      return message.join(', ');
    }

    if (typeof message === 'string') {
      return message;
    }

    if (!error.response) {
      return 'Không thể kết nối đến backend';
    }
  }

  return 'Đã xảy ra lỗi, vui lòng thử lại';
}
// Always retrieve the current account and role from the server.
export async function getCurrentUserRequest(
  signal?: AbortSignal,
): Promise<AuthUser> {
  return (await http.get<AuthUser>('/auth/me', { signal })).data;
}