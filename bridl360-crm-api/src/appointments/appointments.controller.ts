import { Body, Controller, Get, Inject, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { RateLimit } from '../common/rate-limit.js';
import type { AuthUser } from '../common/request.js';
import {
  createAppointmentSchema,
  listAppointmentsSchema,
  updateAppointmentSchema,
  type CreateAppointmentBody,
  type ListAppointmentsQuery,
  type UpdateAppointmentBody,
} from './appointments.schemas.js';
import { AppointmentsService } from './appointments.service.js';

const apptId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

@Controller('appointments')
export class AppointmentsController {
  constructor(@Inject(AppointmentsService) private readonly appts: AppointmentsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query({ schema: listAppointmentsSchema }) q: ListAppointmentsQuery) {
    return this.appts.list(u, q);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', { schema: apptId }) id: number) {
    return this.appts.get(u, id);
  }

  @RateLimit({ limit: 120, windowSec: 900, by: 'user' })
  @Post()
  create(@CurrentUser() u: AuthUser, @Body({ schema: createAppointmentSchema }) b: CreateAppointmentBody) {
    return this.appts.create(u, b);
  }

  @RateLimit({ limit: 240, windowSec: 900, by: 'user' })
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', { schema: apptId }) id: number, @Body({ schema: updateAppointmentSchema }) b: UpdateAppointmentBody) {
    return this.appts.update(u, id, b);
  }
}

@Module({
  controllers: [AppointmentsController],
  providers: [AppointmentsService],
})
export class AppointmentsModule {}
