import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../../../../libs/common/src/database/database.service';

@Controller('health')
export class AuthHealthController {
  constructor(
    private readonly db: DatabaseService,
  ) {}
  @Get()
  async health() {
    const { rows: [row] } = await this.db.query(
      'SELECT count(*)::integer AS count FROM roles WHERE is_active',
    );
    if (!row?.count)
      throw new ServiceUnavailableException(
        'Chưa có dữ liệu vai trò Auth.',
      );
    return {
      service: 'auth-service',
      status: 'ok',
      sessions: 'owned',
      identities: 'owned',
    };
  }
}
