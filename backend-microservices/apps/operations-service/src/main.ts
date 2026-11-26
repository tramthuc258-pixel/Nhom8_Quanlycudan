import { createService } from '../../../libs/common/src/bootstrap';
import { AppModule } from './app.module';
void createService(AppModule, 'OPERATIONS_SERVICE_PORT', 7103);
