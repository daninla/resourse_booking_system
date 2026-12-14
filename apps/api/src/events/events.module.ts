import { Global, Module } from '@nestjs/common';
import { BookingEventsService } from './booking-events.service';
import { EventsController } from './events.controller';

@Global()
@Module({
  controllers: [EventsController],
  providers: [BookingEventsService],
  exports: [BookingEventsService],
})
export class EventsModule {}
