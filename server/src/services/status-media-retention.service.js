export async function purgeExpiredStatusMedia(database, now = new Date()) {
  return database.agentStatus.updateMany({
    where: { expiresAt: { lte: now }, mediaData: { not: null } },
    data: { mediaData: null },
  });
}
