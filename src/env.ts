import { parseConfig } from "./config.ts";

/** The settings, read once. Bun loads .env by itself; on a host, set the same names as environment variables. */
export const env = parseConfig(process.env);
