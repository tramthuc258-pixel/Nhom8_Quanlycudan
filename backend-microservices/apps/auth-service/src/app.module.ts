import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { DatabaseModule } from '../../../libs/common/src/database/database.module';
import { AuthController } from './controllers/auth.controller';
import { AuthInternalController } from './auth-internal.controller';
import { InternalAuthController } from './controllers/internal-auth.controller';
import { AuthHealthController } from './controllers/health.controller';
import { StaffAccountsController } from './controllers/staff-accounts.controller';
import { AuthService } from './services/auth.service';
import { AuthMailService } from './services/auth-mail.service';
import { StaffAccountsService } from './services/staff-accounts.service';
import { IdentityClient } from './integrations/identity.client';
import { IdentityRegistry } from './integrations/identity-registry.service';
import { AuthLocks } from './database/auth-locks';
import { JwtAuthGuard } from './auth/auth.guard';
import { AuthConnectorGuard } from './auth/auth-connector';
import { RolesGuard } from './auth/roles.guard';
import { getJwtSecret, JWT_EXPIRES_IN } from './auth/auth.constants';
import { EventPublisher } from '../../../libs/common/src/events';

@Module({
  imports: [DatabaseModule.forRoot('AUTH_DATABASE_URL'),
    ThrottlerModule.forRoot([{name:'default',ttl:60000,limit:120}]),
    JwtModule.register({secret:getJwtSecret(),signOptions:{expiresIn:JWT_EXPIRES_IN}})],
  controllers:[AuthController,AuthInternalController,InternalAuthController,AuthHealthController,StaffAccountsController],
  providers:[AuthService,AuthMailService,StaffAccountsService,IdentityClient,IdentityRegistry,AuthLocks,
    JwtAuthGuard,AuthConnectorGuard,RolesGuard,EventPublisher,{provide:APP_GUARD,useClass:ThrottlerGuard}],
})
export class AppModule {}
