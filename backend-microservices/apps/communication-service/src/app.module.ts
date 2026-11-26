import { Controller, Get, Module } from '@nestjs/common';
import { AuthenticationModule } from '../../../libs/common/src/auth';
import { DatabaseModule } from '../../../libs/common/src/database/database.module';
import { DatabaseService } from '../../../libs/common/src/database/database.service';
import { AnnouncementsController } from './announcements.controller';
import { AnnouncementsService } from './announcements.service';
import { AuditController, InternalAuditController } from './audit.controller';
import { AuditService } from './audit.service';
import { CommunicationEvents, CommunicationEventsController } from './communication-events';
import { DeviceInstallationsController, DeviceInstallationsRepository } from './device-installations';
import { FirebasePush } from './firebase-push';
import { NotificationsController } from './notifications.controller';
import { NotificationsRepository } from './notifications.repository';
import { PushDeliveryRepository } from './push-delivery.repository';
import { PushDeliveryWorker } from './push-delivery.worker';
import { PushDeviceDirectory } from './push-device-directory';
import { RecipientDirectory } from './recipient-directory';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
@Controller('health')
class HealthController {
 constructor(private readonly db:DatabaseService) {}
 @Get() async health(){await this.db.ping();return {service:'communication-service',status:'ok'};}
 @Get('ready') async ready(){await this.db.query('SELECT 1 FROM notifications LIMIT 1');await this.db.query('SELECT 1 FROM announcements LIMIT 1');return {service:'communication-service',status:'ready'};}
}
@Module({
 imports:[AuthenticationModule,DatabaseModule.forRoot('COMMUNICATION_DATABASE_URL')],
 controllers:[HealthController,AnnouncementsController,AuditController,InternalAuditController,CommunicationEventsController,DeviceInstallationsController,NotificationsController,StorageController],
 providers:[AnnouncementsService,AuditService,CommunicationEvents,DeviceInstallationsRepository,FirebasePush,NotificationsRepository,PushDeliveryRepository,PushDeliveryWorker,PushDeviceDirectory,RecipientDirectory,StorageService],
})
export class AppModule {}
