import { Body, Controller, Delete, Get, HttpCode, Inject, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser, Roles } from '../auth/decorators.js';
import type { AuthUser } from '../common/request.js';
import {
  callSchema,
  createLeadSchema,
  listLeadsSchema,
  noteSchema,
  updateLeadSchema,
  type CallBody,
  type CreateLeadBody,
  type ListLeadsQuery,
  type UpdateLeadBody,
} from './leads.schemas.js';
import { LeadsService } from './leads.service.js';
import { PipelineService } from './pipeline.service.js';

const leadId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

@Controller('leads')
export class LeadsController {
  constructor(@Inject(LeadsService) private readonly leads: LeadsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query({ schema: listLeadsSchema }) q: ListLeadsQuery) {
    return this.leads.list(u, q);
  }

  @Get('stats')
  stats(@CurrentUser() u: AuthUser) {
    return this.leads.stats(u);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', { schema: leadId }) id: number) {
    return this.leads.get(u, id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body({ schema: createLeadSchema }) b: CreateLeadBody) {
    return this.leads.create(u, b);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', { schema: leadId }) id: number, @Body({ schema: updateLeadSchema }) b: UpdateLeadBody) {
    return this.leads.update(u, id, b);
  }

  @Roles('admin', 'manager')
  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() u: AuthUser, @Param('id', { schema: leadId }) id: number) {
    return this.leads.remove(u, id);
  }

  @Get(':id/timeline')
  timeline(@CurrentUser() u: AuthUser, @Param('id', { schema: leadId }) id: number) {
    return this.leads.timeline(u, id);
  }

  @Post(':id/notes')
  addNote(@CurrentUser() u: AuthUser, @Param('id', { schema: leadId }) id: number, @Body({ schema: noteSchema }) b: { body: string }) {
    return this.leads.addNote(u, id, b.body);
  }

  @Post(':id/calls')
  logCall(@CurrentUser() u: AuthUser, @Param('id', { schema: leadId }) id: number, @Body({ schema: callSchema }) b: CallBody) {
    return this.leads.logCall(u, id, b);
  }
}

@Module({
  controllers: [LeadsController],
  providers: [LeadsService, PipelineService],
  exports: [PipelineService],
})
export class LeadsModule {}
