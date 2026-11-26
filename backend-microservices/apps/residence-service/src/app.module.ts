import {Controller,Get,Module} from '@nestjs/common';
import {APP_INTERCEPTOR} from '@nestjs/core';
import {AuthenticationModule} from '../../../libs/common/src/auth';
import {EventPublisher} from '../../../libs/common/src/events';
import {PrismaService} from './database/prisma.service';
import {ResidenceUnitOfWork} from './database/residence-unit-of-work';
import {ResidenceTransactionInterceptor} from './database/residence-transaction.interceptor';
import {PeopleService} from './people/people.service';
import {BuildingAccessService} from './building-access/building-access.service';
import {NotificationsService} from './notifications/notifications.service';
import {ResidentsService} from './residents/residents.service';
import {ResidentsController} from './residents/residents.controller';
import {ApartmentsService} from './apartments/apartments.service';
import {ApartmentsController} from './apartments/apartments.controller';
import {HousingService} from './housing/housing.service';
import {HousingController} from './housing/housing.controller';
import {PublicHousingController} from './housing/public-housing.controller';
import {StaffService} from './staff/staff.service';
import {StaffController} from './staff/staff.controller';
import {InternalController} from './internal/internal.controller';
@Controller('health')
class HealthController{
  constructor(private readonly db:PrismaService){}
  @Get() async health(){await this.db.$queryRaw`SELECT 1`;return {status:'ok',service:'residence-service'};}
}
@Module({imports:[AuthenticationModule],controllers:[HealthController,ResidentsController,ApartmentsController,HousingController,PublicHousingController,StaffController,InternalController],
  providers:[PrismaService,ResidenceUnitOfWork,PeopleService,BuildingAccessService,NotificationsService,ResidentsService,ApartmentsService,HousingService,StaffService,EventPublisher,
    {provide:APP_INTERCEPTOR,useClass:ResidenceTransactionInterceptor}]})
export class AppModule{}
