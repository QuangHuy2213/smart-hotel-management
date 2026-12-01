import {
  BookingCancellationsController,
  HotelCancellationPolicyController,
} from './booking-cancellations.controller.js';
import { BookingCancellationsService } from './booking-cancellations.service.js';
import { BookingServiceRequestsController } from './booking-service-requests.controller.js';
import { BookingServiceRequestsService } from './booking-service-requests.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { HotelAccessModule } from '../hotel-access/hotel-access.module.js';
import { BookingDocumentsService } from './booking-documents.service.js';
import {
  BookingDocumentsController,
  MyBookingDocumentsController,
} from './booking-documents.controller.js';
import { BookingManagementController } from './booking-management.controller.js';
import { BookingManagementService } from './booking-management.service.js';
import { BookingProductsService } from './booking-products.service.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';
import { FrontDeskController } from './front-desk.controller.js';
import { FrontDeskService } from './front-desk.service.js';
import { BookingQrController } from './booking-qr.controller.js';
import { BookingQrService } from './booking-qr.service.js';
import { BookingChangesController } from './booking-changes.controller.js';
import { BookingChangesService } from './booking-changes.service.js';
import { BookingSupportController } from './booking-support.controller.js';
import { BookingSupportService } from './booking-support.service.js';

@Module({
  imports: [FinanceModule, AuthModule, HotelAccessModule],
  controllers: [
    BookingCancellationsController,
    HotelCancellationPolicyController,
    BookingServiceRequestsController,
    BookingSupportController,
    BookingChangesController,
    BookingQrController,
    FrontDeskController,
    BookingDocumentsController,
    MyBookingDocumentsController,
    BookingsController,
    BookingManagementController,
  ],
  providers: [
    BookingCancellationsService,
    BookingServiceRequestsService,
    BookingSupportService,
    BookingChangesService,
    BookingQrService,
    FrontDeskService,
    BookingDocumentsService,
    BookingsService,
    BookingManagementService,
    BookingProductsService,
  ],
  exports: [BookingsService, BookingManagementService, BookingProductsService],
})
export class BookingsModule {}