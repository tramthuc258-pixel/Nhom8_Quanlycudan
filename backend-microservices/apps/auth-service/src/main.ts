import { createService } from '../../../libs/common/src/bootstrap';
import { AppModule } from './app.module';
void createService(AppModule,'AUTH_SERVICE_PORT',7101).catch((error:unknown)=> {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode=1;
});
