import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";
import { db, write, jobInclude, type Tx } from "./repository";
import { Conflict, reserve, consume, sum, roles } from "./domain";
import bcrypt from "bcryptjs";
const id = z.string().uuid(),
  text = z.string().trim().min(1).max(500),
  qty = z.coerce.number().int().min(1).max(9999),
  money = z.coerce.number().int().min(0).max(10000000),
  date = z.string().datetime({ offset: true });
const client = z.object({ name: text, phone: z.string().regex(/^\+7\d{10}$/) }),
  car = z.object({
    clientId: id,
    plate: text,
    brand: text,
    model: text,
    vin: z
      .string()
      .regex(/^[A-HJ-NPR-Z0-9]{17}$/)
      .optional(),
    year: z.coerce.number().int().min(1900).max(2100).optional(),
    km: money,
  });
const slot = z.object({
  id: id.optional(),
  carId: id,
  masterId: id,
  bay: text,
  start: date,
  minutes: qty,
});
const job = z.object({
  carId: id,
  masterId: id,
  slotId: id.optional(),
  complaint: text,
  km: money,
  photo: z
    .string()
    .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/)
    .max(2200000)
    .optional(),
});
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export const notify = (
  t: Tx,
  recipient: string,
  message: string,
  key: string,
  channel = "sms",
) =>
  t.notice.upsert({
    where: { key },
    update: {},
    create: { recipient, message, key, channel },
  });
export type User = { id: string; role: string; name: string };
const desk = ["Администратор"],
  master = ["Мастер"],
  store = ["Кладовщик"];
async function technician(t: Tx, id: string) {
  const m = await t.employee.findFirst({
    where: { id, role: "Мастер", deletedAt: null },
  });
  if (!m) throw new Conflict("Выберите действующего мастера");
  return m;
}
function action<S extends z.ZodTypeAny>(
  schema: S,
  allowed: string[],
  run: (t: Tx, data: z.infer<S>, u: User) => Promise<unknown>,
) {
  return {
    allowed,
    schema,
    exec: (raw: unknown, u: User, name: string) => {
      if (u.role !== "Владелец" && !allowed.includes(u.role))
        throw new Conflict("Нет доступа");
      const d = schema.parse(raw);
      return write(u.id, name, d.jobId || d.id || d.carId || name, (t) =>
        run(t, d, u),
      );
    },
  };
}
async function order(t: Tx, id: string, u: User) {
  const j = await t.job.findFirstOrThrow({
    where: {
      id,
      deletedAt: null,
      ...(u.role === "Мастер" ? { masterId: u.id } : {}),
    },
    include: jobInclude,
  });
  return j;
}
export const commands = {
  client: action(client, desk, (t, d) => t.client.create({ data: d })),
  car: action(car, desk, (t, d) =>
    t.car.create({
      data: { ...d, plate: d.plate.toUpperCase().replace(/\s/g, "") },
    }),
  ),
  slot: action(slot, desk, async (t, d) => {
    await technician(t, d.masterId);
    const start = new Date(d.start),
      end = new Date(+start + d.minutes * 60000);
    const overlap = await t.slot.findFirst({
      where: {
        deletedAt: null,
        id: { not: d.id },
        start: { lt: end },
        end: { gt: start },
        OR: [{ bay: d.bay }, { masterId: d.masterId }],
      },
    });
    if (overlap) throw new Conflict("Пост или мастер уже занят");
    const data = {
      carId: d.carId,
      masterId: d.masterId,
      bay: d.bay,
      start,
      end,
    };
    if (d.id && (await t.job.count({ where: { slotId: d.id } })))
      throw new Conflict("Автомобиль уже принят");
    return d.id
      ? t.slot.update({ where: { id: d.id }, data })
      : t.slot.create({ data });
  }),
  job: action(job, desk, async (t, d, u) => {
    const m = await technician(t, d.masterId);
    const c = await t.car.findUniqueOrThrow({
      where: { id: d.carId },
      include: { client: true },
    });
    if (d.km < c.km) throw new Conflict("Пробег меньше предыдущего");
    if (d.slotId)
      await t.slot.findFirstOrThrow({
        where: { id: d.slotId, carId: c.id, masterId: m.id },
      });
    await t.car.update({ where: { id: c.id }, data: { km: d.km } });
    const j = await t.job.create({
      data: { ...d, history: { create: { status: 0, actor: u.name } } },
    });
    await notify(
      t,
      c.client.phone,
      "Автомобиль принят. Наряд №" + j.number,
      j.id + "intake",
    );
    await notify(
      t,
      m.email,
      "Назначен наряд №" + j.number,
      j.id + "master",
      "email",
    );
    return j;
  }),
  line: action(
    z.object({ jobId: id, itemId: id, kind: z.enum(["service", "part"]), qty }),
    desk,
    async (t, d, u) => {
      const j = await order(t, d.jobId, u);
      if (j.status > 2 || j.approval) throw new Conflict("Смета зафиксирована");
      const part =
        d.kind === "part"
          ? await t.part.findUniqueOrThrow({ where: { id: d.itemId } })
          : null;
      const item =
        part ??
        (await t.service.findUniqueOrThrow({ where: { id: d.itemId } }));
      if (part)
        await t.part.update({
          where: { id: part.id },
          data: { reserved: reserve(part.stock, part.reserved, d.qty) },
        });
      return t.line.create({
        data: {
          jobId: j.id,
          qty: d.qty,
          name: item.name,
          price: item.price,
          minutes: "minutes" in item ? Number(item.minutes) : 0,
          partId: part?.id,
          serviceId: part ? null : item.id,
        },
      });
    },
  ),
  discount: action(
    z.object({ jobId: id, percent: z.coerce.number().int().min(0).max(100) }),
    desk,
    async (t, d, u) => {
      const j = await order(t, d.jobId, u);
      if (j.status > 2 || j.approval) throw new Conflict("Смета зафиксирована");
      return t.job.update({
        where: { id: j.id },
        data: { discount: d.percent },
      });
    },
  ),
  estimate: action(z.object({ jobId: id }), desk, async (t, d, u) => {
    const j = await order(t, d.jobId, u);
    if (j.status !== 2 || !j.lines.length || j.decision === "accepted")
      throw new Conflict("Проверьте этап и состав сметы");
    const token = randomBytes(32).toString("hex");
    await t.job.update({
      where: { id: j.id },
      data: { approval: digest(token), decision: null },
    });
    const link = process.env.PUBLIC_URL + "/estimate/" + token;
    await notify(t, j.car.client.phone, "Согласуйте смету: " + link, token);
    return { link };
  }),
  finish: action(
    z.object({ jobId: id, lineId: id }),
    [...desk, ...master],
    async (t, d, u) => {
      const j = await order(t, d.jobId, u);
      if (j.status !== 3)
        throw new Conflict("Сначала переведите наряд в работу");
      const l = j.lines.find((l) => l.id === d.lineId);
      if (!l || l.done)
        throw new Conflict("Строка уже выполнена или отсутствует");
      if (l.partId) {
        const p = await t.part.findUniqueOrThrow({ where: { id: l.partId } });
        const balances = consume(p.stock, p.reserved, l.qty);
        await t.part.update({ where: { id: p.id }, data: balances });
        await t.movement.create({
          data: {
            partId: p.id,
            jobId: j.id,
            qty: -l.qty,
            reference: "Списание по наряду №" + j.number,
          },
        });
        if (balances.stock <= p.minimum)
          await notify(
            t,
            "Кладовщик",
            "Минимальный остаток: " + p.name,
            l.id,
            "internal",
          );
      }
      return t.line.update({
        where: { id: l.id },
        data: { done: true, completedAt: new Date() },
      });
    },
  ),
  status: action(
    z.object({ jobId: id, status: z.coerce.number().int().min(1).max(7) }),
    [...desk, ...master],
    async (t, d, u) => {
      const j = await order(t, d.jobId, u);
      const edges = [[1], [2], [3], [4, 5], [3], [6], [7], []];
      if (
        !edges[j.status].includes(d.status) ||
        (u.role === "Мастер" && d.status >= 6)
      )
        throw new Conflict("Переход недоступен");
      if (d.status === 3 && j.decision !== "accepted")
        throw new Conflict("Клиент должен согласовать смету");
      if (d.status === 5 && j.lines.some((l) => !l.done))
        throw new Conflict("Остались невыполненные позиции");
      if (
        d.status === 7 &&
        j.payments.reduce((s, p) => s + p.amount, 0) < sum(j.lines, j.discount)
      )
        throw new Conflict("Осталась задолженность");
      if (d.status === 5)
        await notify(
          t,
          j.car.client.phone,
          "Автомобиль готов к выдаче",
          j.id + "ready",
        );
      return t.job.update({
        where: { id: j.id },
        data: {
          status: d.status,
          history: { create: { actor: u.name, status: d.status } },
        },
      });
    },
  ),
  payment: action(
    z.object({
      jobId: id,
      amount: money.positive(),
      method: z.enum(["Наличные", "Карта", "Перевод"]),
      receipt: id,
    }),
    desk,
    async (t, d, u) => {
      const prev = await t.payment.findUnique({
        where: { receipt: d.receipt },
      });
      if (
        prev &&
        prev.jobId === d.jobId &&
        prev.amount === d.amount &&
        prev.method === d.method
      )
        return prev;
      const j = await order(t, d.jobId, u);
      if (
        j.decision !== "accepted" ||
        j.status === 7 ||
        d.amount >
          sum(j.lines, j.discount) -
            j.payments.reduce((s, p) => s + p.amount, 0)
      )
        throw new Conflict("Проверьте сумму и состояние наряда");
      return t.payment.create({ data: d });
    },
  ),
  service: action(
    z.object({ name: text, price: money, minutes: qty }),
    [],
    (t, d) => t.service.create({ data: d }),
  ),
  part: action(
    z.object({ name: text, price: money, minimum: money }),
    store,
    (t, d) => t.part.create({ data: d }),
  ),
  supplier: action(z.object({ name: text }), store, (t, d) =>
    t.supplier.create({ data: d }),
  ),
  receive: action(
    z.object({ partId: id, supplierId: id, qty, reference: text }),
    store,
    async (t, d) => {
      await t.part.update({
        where: { id: d.partId },
        data: { stock: { increment: d.qty } },
      });
      return t.movement.create({ data: d });
    },
  ),
  maintenance: action(
    z.object({ carId: id, due: date, dueKm: money }),
    desk,
    (t, d) =>
      t.car.update({
        where: { id: d.carId },
        data: { due: new Date(d.due), dueKm: d.dueKm },
      }),
  ),
  employee: action(
    z.object({
      name: text,
      email: z.string().email(),
      password: z.string().min(12).max(72),
      role: z.enum(roles),
      rate: money.max(100),
      hourly: money,
    }),
    [],
    async (t, d) => {
      const { password, ...data } = d;
      return t.employee.create({
        data: { ...data, hash: await bcrypt.hash(password, 12) },
        select: { id: true },
      });
    },
  ),
};
export async function schedule() {
  await db.$transaction(async (t) => {
    for (const c of await t.car.findMany({
      where: {
        deletedAt: null,
        OR: [{ due: { lte: new Date() } }, { dueKm: { not: null } }],
      },
      include: { client: true },
    })) {
      if (
        (c.due && c.due <= new Date()) ||
        (c.dueKm !== null && c.km >= c.dueKm)
      )
        await notify(
          t,
          c.client.phone,
          "Пора записаться на ТО: " + c.plate,
          c.id + ":" + c.due?.toISOString() + ":" + c.dueKm,
        );
    }
  });
}
