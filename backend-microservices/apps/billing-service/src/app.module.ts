import {Module} from '@nestjs/common';
import {AuthenticationModule} from '../../../libs/common/src/auth';
import {EventPublisher} from '../../../libs/common/src/events';
import {PrismaModule} from './database/prisma.module';
import {BillingInvoiceLocks} from './database/invoice-locks';
import {BuildingAccessService} from './auth/building-access.service';
import {BillingNotifications} from './services/billing-notifications.service';
import {InvoicesService} from './services/invoices.service';
import {VnpayService} from './services/vnpay.service';
import {InvoicesController} from './controllers/invoices.controller';
import {VnpayController} from './controllers/vnpay.controller';
import {BillingInternalController} from './controllers/internal.controller';
import {BillingHealthController} from './controllers/health.controller';
import {FeeTypesController} from './controllers/fee-types.controller';
import {FeeTypesService} from './services/fee-types.service';
@Module({imports:[AuthenticationModule,PrismaModule],controllers:[InvoicesController,VnpayController,BillingInternalController,BillingHealthController,FeeTypesController],providers:[BillingInvoiceLocks,BuildingAccessService,BillingNotifications,InvoicesService,VnpayService,EventPublisher,FeeTypesService]})
export class AppModule{}
