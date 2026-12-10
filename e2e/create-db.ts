import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const target = new URL(process.env.DATABASE_URL!);
const dbName = target.pathname.slice(1);
if (!/^[a-z0-9_]+_e2e$/.test(dbName)) throw new Error(`Refusing to use "${dbName}" for e2e: the name must end in _e2e.`);
target.pathname = "/postgres";
const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: target.toString() }) });
const rows = await admin.$queryRaw<unknown[]>`SELECT 1 FROM pg_database WHERE datname = ${dbName}`;
if (rows.length === 0) await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
await admin.$disconnect();
