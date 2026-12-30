import "dotenv/config";
import { defineConfig } from "prisma/config";

/**
 * Read by the Prisma CLI only. Migrations must not go through Supabase's
 * transaction pooler, so they use DIRECT_URL; the running server uses
 * DATABASE_URL (see src/db.ts). `prisma generate` needs no database, so a
 * missing address is not an error here.
 */
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? "" },
});
