import { db } from "../config/db";

export async function saveMessage(userId: string, role: string, content: string, toolCalls: any[] = []) {
  return db.chatMessage.create({
    data: { userId, role, content, toolCalls },
  });
}

export async function getHistory(userId: string, limit = 50) {
  const messages = await db.chatMessage.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  return messages.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    toolCalls: m.toolCalls,
    createdAt: m.createdAt,
  }));
}

export async function clearHistory(userId: string) {
  await db.chatMessage.deleteMany({ where: { userId } });
  return { cleared: true };
}
