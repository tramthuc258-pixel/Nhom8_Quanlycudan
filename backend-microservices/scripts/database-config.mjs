export const domains=['auth','residence','operations','billing','communication'];

export function databaseOptions(domain,env){
  if(!domains.includes(domain))throw new Error('Unknown database owner.');
  const key=domain.toUpperCase()+'_DB_PASSWORD';
  if(!env[key])throw new Error('Missing '+key+'.');
  return {host:env.TARGET_DATABASE_HOST??'127.0.0.1',port:Number(env.TARGET_DATABASE_PORT??55440),user:'homie_'+domain,password:env[key],database:'homie_core_'+domain};
}
