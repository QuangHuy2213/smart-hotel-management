import { BusinessModule } from './business/business.module.js';
import { MailModule } from './mail/mail.module.js';
import { VouchersModule } from './vouchers/vouchers.module.js';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { AmenitiesModule } from './amenities/amenities.module.js';
import { HotelsModule } from './hotels/hotels.module.js';
import { RoomTypesModule } from './room-types/room-types.module.js';
import { RoomsModule } from './rooms/rooms.module.js';
import { AvailabilityModule } from './availability/availability.module.js';
import { BookingsModule } from './bookings/bookings.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { ReviewsModule } from './reviews/reviews.module.js';
import { FavoritesModule } from './favorites/favorites.module.js';
import { InteractionsModule } from './interactions/interactions.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OutboxModule } from './outbox/outbox.module.js';
import { PartnersModule } from './partners/partners.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { SettlementsModule } from './settlements/settlements.module.js';
import { DiscoveryModule } from './discovery/discovery.module.js';
import { RoomOperationsModule } from './room-operations/room-operations.module.js';
import { ChatbotModule } from './chatbot/chatbot.module.js'
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    PrismaModule,
    BusinessModule,
    MailModule,
    AuthModule,
    LocationsModule,
    AmenitiesModule,
    HotelsModule,
    RoomTypesModule,
    RoomsModule,
    AvailabilityModule,
    BookingsModule,
    PaymentsModule,
    RealtimeModule,
    ReviewsModule,
    FavoritesModule,
    InteractionsModule,
    NotificationsModule,
    OutboxModule,
    PartnersModule,
    FinanceModule,
    SettlementsModule,
    DiscoveryModule,
    VouchersModule,
    RoomOperationsModule,
    ChatbotModule,
  ],
  controllers: [AppController],
})
export class AppModule {}