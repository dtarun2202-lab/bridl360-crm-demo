import { Module } from '@nestjs/common';
import { LeadsModule } from '../leads/leads.controller.js';
import { IngestController, IntegrationsController } from './ingest.controller.js';
import { IngestProcessor } from './ingest.processor.js';
import { IngestService } from './ingest.service.js';

@Module({
  imports: [LeadsModule],
  controllers: [IngestController, IntegrationsController],
  providers: [IngestService, IngestProcessor],
  exports: [IngestService, IngestProcessor],
})
export class IngestModule {}
