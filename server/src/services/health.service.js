export async function checkDatabaseConnection(database) {
  await database.$queryRaw`SELECT 1`;
}
