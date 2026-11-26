import { defineConfig } from 'prisma/config';
export default defineConfig({schema:'prisma/schema.prisma', datasource:{url: process.env.OPERATIONS_DATABASE_URL ?? 'postgresql://localhost/homie_operations'}});
