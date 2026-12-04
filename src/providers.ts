import { db } from "./repository";
type Delivery = { recipient: string; message: string; key: string };
export interface NotificationProvider {
  deliver(notice: Delivery): Promise<void>;
}
class LocalDelivery implements NotificationProvider {
  async deliver(_notice: Delivery) {
    /* The local inbox is the delivery destination. No network request is made. */
  }
}
const providers: Record<string, NotificationProvider> = Object.fromEntries(
  ["sms", "telegram", "email", "internal"].map((c) => [c, new LocalDelivery()]),
);
export async function dispatch() {
  for (const item of await db.notice.findMany({
    where: { state: "queued" },
    take: 100,
    orderBy: { createdAt: "asc" },
  })) {
    const provider = providers[item.channel];
    if (!provider) continue;
    await provider.deliver(item);
    await db.notice.updateMany({
      where: { id: item.id, state: "queued" },
      data: {
        state: item.channel === "internal" ? "В панели" : "Локальная очередь",
      },
    });
  }
}
