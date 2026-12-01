import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { AuthenticatedUser } from '../interfaces/auth-user.interface.js';

@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard(
  'jwt',
) {
  handleRequest<
    TUser = AuthenticatedUser | null,
  >(
    error: unknown,
    user: unknown,
  ): TUser {
    if (error) {
      throw error;
    }

    return (
      user || null
    ) as unknown as TUser;
  }
}