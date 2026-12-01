
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { OutboxWorkerService } from './outbox-worker.service.js';

@Module({
  imports: [
    PrismaModule,
    RealtimeModule,
  ],
  providers: [
    OutboxWorkerService,
  ],
})
export class OutboxModule {}
