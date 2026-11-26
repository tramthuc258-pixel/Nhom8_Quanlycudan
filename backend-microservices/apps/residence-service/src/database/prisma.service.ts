import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const connectionString = process.env.RESIDENCE_DATABASE_URL;
    if (!connectionString) throw new Error('Thiếu RESIDENCE_DATABASE_URL.');
    const schema=process.env.RESIDENCE_DATABASE_SCHEMA??'public';
    if(!/^[a-z_][a-z0-9_]*$/.test(schema))throw new Error('Invalid Residence schema.');
    super({adapter:new PrismaPg({connectionString,options:`-c search_path=${schema}`},{schema})});
  }
  async onModuleInit() { await this.$connect(); }
  async onModuleDestroy() { await this.$disconnect(); }
}
