import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { IdempotencyModule } from '../idempotency/idempotency.module';
import { BookingPolicy } from './booking.policy';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [AuditModule, IdempotencyModule],
  controllers: [BookingsController],
  providers: [BookingsService, BookingPolicy],
})
export class BookingsModule {}
