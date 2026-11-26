import 'dotenv/config';
import {defineConfig} from 'prisma/config';
export default defineConfig({schema:'prisma/schema.prisma',datasource:{url:process.env.RESIDENCE_DATABASE_URL}});
