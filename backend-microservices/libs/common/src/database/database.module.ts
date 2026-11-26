import { DynamicModule, Logger, Module } from '@nestjs/common';
import { Pool } from 'pg';
import { DATABASE_POOL } from './database.constants';
import { DatabaseService } from './database.service';

@Module({})
export class DatabaseModule {
  static forRoot(connectionStringEnvironmentKey: string): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [
        {
          provide: DATABASE_POOL,
          useFactory: (): Pool => {
            const connectionString =
              process.env[connectionStringEnvironmentKey];
            if (!connectionString) {
              throw new Error(
                `Missing required environment variable ${connectionStringEnvironmentKey}.`,
              );
            }
            const pool = new Pool({
              connectionString,
              connectionTimeoutMillis: 5000,
              query_timeout: 15000,
              keepAlive: true,
            });
            pool.on('error', () =>
              new Logger('DatabasePool').warn(
                'Kết nối nhàn rỗi bị ngắt; pool sẽ tạo kết nối mới.',
              ),
            );
            return pool;
          },
        },
        DatabaseService,
      ],
      exports: [DatabaseService],
    };
  }
}
