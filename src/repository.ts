import { PrismaClient, Prisma } from "@prisma/client";
export const db = new PrismaClient();
export type Tx = Prisma.TransactionClient;
export async function write<T>(
  actor: string,
  action: string,
  entity: string,
  fn: (t: Tx) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(
        async (t) => {
          const value = await fn(t);
          await t.audit.create({ data: { actor, action, entity } });
          return value;
        },
        { isolationLevel: "Serializable" },
      );
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2034" &&
        attempt < 3
      )
        continue;
      throw e;
    }
  }
}
export const jobInclude = {
  car: { include: { client: true } },
  master: { select: { id: true, name: true, rate: true, hourly: true } },
  lines: true,
  payments: true,
  history: { orderBy: { createdAt: "asc" as const } },
};
