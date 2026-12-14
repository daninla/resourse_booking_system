import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { BookingPolicy } from './booking.policy';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [AuditModule],
  controllers: [BookingsController],
  providers: [BookingsService, BookingPolicy],
})
export class BookingsModule {}
