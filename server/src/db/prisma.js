import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";

let prismaClient;

export function getPrismaClient(databaseUrl, poolOptions = {}) {
  if (!prismaClient) {
    const adapter = new PrismaPg({ connectionString: databaseUrl, ...poolOptions });
    prismaClient = new PrismaClient({ adapter });
  }
  return prismaClient;
}

export async function disconnectPrisma() {
  if (prismaClient) await prismaClient.$disconnect();
}
