import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

@Injectable()
export class OperationsDatabase implements OnModuleDestroy {
  private readonly pool = new Pool({ connectionString: process.env.OPERATIONS_DATABASE_URL, max: 8,
    connectionTimeoutMillis: 5000, query_timeout: 12000, keepAlive: true });
  constructor() { this.pool.on('error', () => {}); }
  query<T extends QueryResultRow = any>(sql: string, values?: any[]) { return this.pool.query<T>(sql, values); }
  async transaction<T>(task: (tx: PoolClient) => Promise<T>): Promise<T> {
    const tx = await this.pool.connect();
    try { await tx.query('BEGIN'); const result = await task(tx); await tx.query('COMMIT'); return result; }
    catch (error) { await tx.query('ROLLBACK').catch(() => {}); throw error; }
    finally { tx.release(); }
  }
  onModuleDestroy() { return this.pool.end(); }
}
