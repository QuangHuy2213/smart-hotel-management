import { BookingsModule } from '../bookings/bookings.module.js';
import { SettlementsModule } from '../settlements/settlements.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

@Module({
  imports: [BookingsModule, SettlementsModule, FinanceModule, AuthModule, RealtimeModule],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}