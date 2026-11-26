import {Controller,Get} from '@nestjs/common';
import {PrismaService} from '../database/prisma.service';
@Controller()export class BillingHealthController{
 constructor(private readonly prisma:PrismaService){}
 @Get('health')health(){return {status:'ok',service:'billing-service'};}
 @Get('ready')async ready(){await this.prisma.$queryRaw`SELECT 1`;return this.health();}
}
