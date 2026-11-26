import { Module } from '@nestjs/common';
import { AuthenticationModule } from '../../../libs/common/src/auth';
import { EventPublisher } from '../../../libs/common/src/events';
import { PrismaService } from './database/prisma.service';
import { OperationsDatabase } from './database/operations-database';
import { OperationsDirectory } from './services/operations-directory.service';
import { OperationsNotifications } from './services/operations-notifications.service';
import { BuildingAccessService } from './auth/building-access.service';
import { ResidentLocks } from './database/resident-locks';
import { AmenityLocks } from './database/amenity-locks';
import { SecurityLocks } from './database/security-locks';
import { ResidentServicesService } from './services/resident-services.service';
import { AmenitiesService } from './services/amenities.service';
import { SecurityIncidentsService } from './services/security-incidents.service';
import { TemporaryStaysService } from './services/temporary-stays.service';
import { ResidentServicesController } from './controllers/resident-services.controller';
import { AmenitiesController } from './controllers/amenities.controller';
import { SecurityIncidentsController } from './controllers/security-incidents.controller';
import { TemporaryStaysController } from './controllers/temporary-stays.controller';
import { OperationsHealthController, OperationsInternalController } from './controllers/internal.controller';
import { MaintenanceController } from './maintenance/maintenance.controller';
import { MaintenanceService } from './maintenance/maintenance.service';
import { MaintenanceRepository } from './maintenance/maintenance.repository';
import { ResidenceClient } from './maintenance/residence.client';

@Module({
  imports: [AuthenticationModule],
  controllers: [ResidentServicesController, AmenitiesController, SecurityIncidentsController, TemporaryStaysController,
    OperationsInternalController, OperationsHealthController, MaintenanceController],
  providers: [PrismaService, OperationsDatabase, OperationsDirectory, OperationsNotifications, BuildingAccessService,
    ResidentLocks, AmenityLocks, SecurityLocks, ResidentServicesService, AmenitiesService, SecurityIncidentsService,
    TemporaryStaysService, MaintenanceService, MaintenanceRepository, ResidenceClient, EventPublisher],
})
export class AppModule {}
