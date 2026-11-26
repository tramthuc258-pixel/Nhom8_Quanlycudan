import 'dotenv/config';
import {createService} from '../../../libs/common/src/bootstrap';
import {AppModule} from './app.module';
void createService(AppModule,'BILLING_SERVICE_PORT',7106);
