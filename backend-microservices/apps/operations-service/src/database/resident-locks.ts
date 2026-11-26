import {
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Pool } from 'pg';

@Injectable()
export class ResidentLocks implements OnModuleDestroy {
  // Keep the held lock separate from the pool making Prisma queries.
  private readonly locks = new Pool({
    connectionString: process.env.OPERATIONS_DATABASE_URL,
    max: 8,
    connectionTimeoutMillis: 4500,
  });

  async run<T>(residentId: string, task: () => Promise<T>): Promise<T> {
    const connection = await this.locks.connect().catch(() => {
      throw new ServiceUnavailableException('Resident đang bận. Hãy thử lại.');
    });
    try {
      await connection.query('BEGIN');
      await connection.query("SET LOCAL lock_timeout = '4500ms'");
      try {
        await connection.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 7133))',
          [residentId],
        );
      } catch {
        throw new ServiceUnavailableException(
          'Yêu cầu đang được xử lý. Hãy thử lại.',
        );
      }
      return await task();
    } finally {
      try {
        await connection.query('ROLLBACK');
        connection.release();
      } catch {
        connection.release(true);
      }
    }
  }

  onModuleDestroy(): Promise<void> {
    return this.locks.end();
  }
}
