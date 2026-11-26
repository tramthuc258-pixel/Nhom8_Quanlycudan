import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { GatewayAuditJournal } from './gateway-audit.service';

@Controller('health')
export class GatewayHealthController {
  constructor(private readonly audit: GatewayAuditJournal) {}
  @Get('ready')
  async ready():Promise<object>{
    const services=[['AUTH',7101],['RESIDENCE',7102],['OPERATIONS',7103],['BILLING',7106],['COMMUNICATION',7104]] as const;
    const result=await Promise.all(services.map(async([name,port])=>{
      try{const response=await fetch(new URL('/api/health',process.env[name+'_SERVICE_URL']??'http://127.0.0.1:'+port),{signal:AbortSignal.timeout(5000),redirect:'error'});await response.arrayBuffer();return {service:name.toLowerCase(),ready:response.ok};}
      catch{return {service:name.toLowerCase(),ready:false};}
    }));
    if(result.some(s=>!s.ready))throw new ServiceUnavailableException({status:'not-ready',services:result});
    return {status:'ok',services:result};
  }
  @Get()
  async health(): Promise<object> {
    return {
      status: 'ok',
      service: 'api-gateway',
      timestamp: new Date().toISOString(),
      audit: await this.audit.status(),
    };
  }
}
