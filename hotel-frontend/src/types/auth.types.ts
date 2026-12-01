export type UserRole =
  | 'CUSTOMER'
  | 'STAFF'
  | 'ADMIN';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string | null;
  role: UserRole;
  status?: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  message: string;
  user: AuthUser;
  accessToken: string;
  tokenType: string;
  expiresIn: number;
}