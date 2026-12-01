import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { FavoritesController } from './favorites.controller.js';
import { FavoritesService } from './favorites.service.js';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
  ],
  controllers: [
    FavoritesController,
  ],
  providers: [
    FavoritesService,
  ],
  exports: [
    FavoritesService,
  ],
})
export class FavoritesModule {}