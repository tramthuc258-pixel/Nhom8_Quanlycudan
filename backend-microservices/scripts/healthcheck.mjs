const ports={'api-gateway':7000,'auth-service':7101,'residence-service':7102,'operations-service':7103,'billing-service':7106,'communication-service':7104};
const app=process.env.APP_NAME;
try{
 const result=await fetch('http://127.0.0.1:'+ports[app]+(app==='api-gateway'?'/health/ready':'/api/health'),{signal:AbortSignal.timeout(4500)});
 await result.arrayBuffer();process.exitCode=result.ok?0:1;
}catch{process.exitCode=1;}
