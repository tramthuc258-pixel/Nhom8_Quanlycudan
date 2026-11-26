import { createService } from '../../../libs/common/src/bootstrap';
import { AppModule } from './app.module';
void createService(AppModule,'COMMUNICATION_SERVICE_PORT',7104).catch((error:unknown)=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
