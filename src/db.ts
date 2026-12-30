import { PrismaPg } from "@prisma/adapter-pg";
import { env } from "./env.ts";
import { PrismaClient } from "./generated/prisma/client.ts";

/** One client for the whole server, on the pooled connection. */
export const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.databaseUrl }) });
