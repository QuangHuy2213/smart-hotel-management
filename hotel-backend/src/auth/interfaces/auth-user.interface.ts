import { UserRole } from '../../generated/prisma/client.js';

export interface JwtPayload {
  ver?: number;
  sub: string;
  email: string;
  role: UserRole;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
}