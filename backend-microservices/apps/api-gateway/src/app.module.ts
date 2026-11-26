import { Module } from '@nestjs/common';
import { GatewayHealthController } from './gateway-health.controller';
import { ProxyController } from './proxy.controller';
import { ProxyService } from './proxy.service';
import { GatewayAuditJournal } from './gateway-audit.service';

@Module({
  controllers: [GatewayHealthController, ProxyController],
  providers: [ProxyService,GatewayAuditJournal],
})
export class AppModule {}
