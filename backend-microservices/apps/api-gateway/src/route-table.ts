import {NotFoundException} from '@nestjs/common';
export interface ServiceRoute {prefix:string;environmentKey:string;defaultUrl:string;}
const groups:Record<string,{port:number;routes:string[]}>= {
 AUTH:{port:7101,routes:['staff-building-assignments/staff','auth']},
 RESIDENCE:{port:7102,routes:['apartments','buildings','residents','apartment-memberships','household-members','residence-verification','staff-building-assignments','housing','public/housing','residence']},
 OPERATIONS:{port:7103,routes:['maintenance-requests','resident-services','amenities','security-incidents','temporary-stays']},
 BILLING:{port:7106,routes:['invoices','payments/vnpay','billing']},
 COMMUNICATION:{port:7104,routes:['announcements','notifications','device-installations','audit-logs','storage']},
};
export const SERVICE_ROUTES:ServiceRoute[]=Object.entries(groups).flatMap(([domain,group])=>group.routes.flatMap(path=>['/api/','/api/micro/'].map(prefix=>({prefix:prefix+path,environmentKey:domain+'_SERVICE_URL',defaultUrl:'http://127.0.0.1:'+group.port})))).sort((a,b)=>b.prefix.length-a.prefix.length);
export function resolveTarget(path:string):string {
 if(!path.startsWith('/')||path.startsWith('//')||/[\\\u0000-\u0020\u007f]/.test(path))throw new NotFoundException();
 const normalized=new URL(path,'http://gateway.local').pathname;
 const rawPath=path.split(/[?#]/,1)[0];
 if(/%2f|%5c|%2e/i.test(rawPath)||normalized.includes('\\'))throw new NotFoundException();
 const route=SERVICE_ROUTES.find(r=>normalized===r.prefix||normalized.startsWith(r.prefix+'/'));
 if(!route)throw new NotFoundException('Đường dẫn không thuộc API công khai của Homie.');
 return process.env[route.environmentKey]??route.defaultUrl;
}
