import { dispatch } from "./providers";
import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { existsSync } from "node:fs";
import { z } from "zod";
import PDFDocument from "pdfkit";
import Excel from "exceljs";
import swagger from "swagger-ui-express";
import { Prisma } from "@prisma/client";
import { db, write, jobInclude } from "./repository";
import { commands, digest, schedule, type User } from "./workflow";
import { Conflict, sum, statuses } from "./domain";
const app = express(),
  secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32)
  throw Error("JWT_SECRET: минимум 32 символа");
const key = secret;
app.disable("x-powered-by");
app.use(express.json({ limit: "3mb" }));
app.use("/api", (_, r, n) => {
  r.set("Cache-Control", "no-store");
  n();
});
const fail = (r: Response, status: number, error: string) =>
  r.status(status).json({ error });
const cookie = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: process.env.PUBLIC_URL?.startsWith("https:"),
  path: "/api/session",
};
const refresh = (q: Request) =>
  String(q.headers.cookie || "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith("refresh="))
    ?.slice(8) || "";
function access(u: User) {
  return jwt.sign({ sub: u.id }, key, { expiresIn: "15m", algorithm: "HS256" });
}
async function issue(r: Response, u: User, old?: string) {
  const token = randomBytes(48).toString("hex");
  await db.$transaction(async (t) => {
    if (old) await t.session.delete({ where: { token: digest(old) } });
    await t.session.create({
      data: {
        employeeId: u.id,
        token: digest(token),
        expires: new Date(Date.now() + 604800000),
      },
    });
  });
  r.cookie("refresh", token, { ...cookie, maxAge: 604800000 }).json({
    access: access(u),
    user: { id: u.id, name: u.name, role: u.role },
  });
}
app.post("/api/session/login", async (q, r) => {
  const d = z
    .object({ email: z.string().email(), password: z.string().max(72) })
    .parse(q.body);
  const u = await db.employee.findFirst({
    where: { email: d.email, deletedAt: null },
  });
  if (!u || !(await bcrypt.compare(d.password, u.hash))) {
    fail(r, 401, "Неверная почта или пароль");
    return;
  }
  await issue(r, u);
});
app.post("/api/session/refresh", async (q, r) => {
  const token = refresh(q);
  const s = await db.session.findUnique({
    where: { token: digest(token) },
    include: { employee: true },
  });
  if (!s || s.expires < new Date() || s.employee.deletedAt) {
    fail(r, 401, "Войдите в систему");
    return;
  }
  await issue(r, s.employee, token);
});
app.post("/api/session/logout", async (q, r) => {
  await db.session.deleteMany({ where: { token: digest(refresh(q)) } });
  r.clearCookie("refresh", cookie).json({ ok: true });
});
app.all("/api/estimate/:token", async (q, r) => {
  const token = digest(q.params.token);
  const j = await db.job.findFirstOrThrow({
    where: { approval: token },
    include: { lines: true },
  });
  if (q.method === "GET") {
    r.json({
      number: j.number,
      lines: j.lines.map(({ name, qty, price }) => ({ name, qty, price })),
      total: sum(j.lines, j.discount),
      decision: j.decision,
    });
    return;
  }
  if (q.method !== "POST") {
    r.sendStatus(405);
    return;
  }
  const decision = z.enum(["accepted", "declined"]).parse(q.body.decision);
  await write("Клиент", "Согласование", j.id, async (t) => {
    const result = await t.job.updateMany({
      where: { id: j.id, approval: token, decision: null, status: 2 },
      data: {
        decision,
        approvedAt: new Date(),
        ...(decision === "declined" ? { approval: null } : {}),
      },
    });
    if (!result.count) throw new Conflict("Смета уже обработана");
  });
  r.json({ ok: true });
});
app.use("/api", async (q, r, n) => {
  let sub;
  try {
    const p = jwt.verify((q.headers.authorization || "").slice(7), key, {
      algorithms: ["HS256"],
    });
    sub = typeof p === "object" ? p.sub : null;
  } catch {}
  if (typeof sub !== "string") {
    fail(r, 401, "Сессия истекла");
    return;
  }
  const u = await db.employee.findFirst({
    where: { id: sub, deletedAt: null },
    select: { id: true, role: true, name: true },
  });
  if (!u) {
    fail(r, 401, "Сотрудник недоступен");
    return;
  }
  r.locals.user = u;
  n();
});
app.post("/api/do/:name", async (q, r) => {
  const cmd = Object.hasOwn(commands, q.params.name)
    ? commands[q.params.name as keyof typeof commands]
    : null;
  if (!cmd) {
    fail(r, 404, "Неизвестная команда");
    return;
  }
  const u: User = r.locals.user;
  if (u.role !== "Владелец" && !cmd.allowed.includes(u.role)) {
    fail(r, 403, "Нет доступа");
    return;
  }
  r.json({ data: await cmd.exec(q.body, u, q.params.name) });
});
app.get("/api/state", async (q, r) => {
  const u: User = r.locals.user,
    owner = u.role === "Владелец",
    desk = owner || u.role === "Администратор",
    store = owner || u.role === "Кладовщик",
    work = desk || u.role === "Мастер";
  const jobs = work
    ? await db.job.findMany({
        where: { deletedAt: null, ...(desk ? {} : { masterId: u.id }) },
        include: jobInclude,
        orderBy: { number: "desc" },
      })
    : [];
  const [
    clients,
    cars,
    masters,
    slots,
    services,
    parts,
    suppliers,
    moves,
    notices,
    audits,
  ] = await Promise.all([
    desk ? db.client.findMany() : [],
    desk ? db.car.findMany() : [],
    desk
      ? db.employee.findMany({
          where: { deletedAt: null, ...(owner ? {} : { role: "Мастер" }) },
          select: { id: true, name: true, role: true },
        })
      : [],
    desk
      ? db.slot.findMany({
          include: { car: true, master: { select: { name: true } } },
          orderBy: { start: "asc" },
        })
      : [],
    work ? db.service.findMany() : [],
    store || desk ? db.part.findMany() : [],
    store ? db.supplier.findMany() : [],
    store
      ? db.movement.findMany({
          orderBy: { createdAt: "desc" },
          include: { part: true, supplier: true },
        })
      : [],
    owner
      ? db.notice.findMany({ orderBy: { createdAt: "desc" } })
      : store
        ? db.notice.findMany({ where: { recipient: "Кладовщик" } })
        : [],
    owner
      ? db.audit.findMany({ take: 100, orderBy: { createdAt: "desc" } })
      : [],
  ]);
  r.json({
    user: u,
    clients,
    cars,
    masters,
    slots,
    services,
    parts,
    suppliers,
    moves,
    notices,
    audits,
    jobs: jobs.map((j) => ({
      id: j.id,
      number: j.number,
      car: j.car.brand + " " + j.car.model,
      plate: j.car.plate,
      client: desk ? j.car.client.name : undefined,
      master: j.master.name,
      complaint: j.complaint,
      km: j.km,
      status: j.status,
      decision: j.decision,
      photo: j.photo,
      lines: j.lines,
      history: j.history,
      total: sum(j.lines, j.discount),
      paid: desk ? j.payments.reduce((s, p) => s + p.amount, 0) : undefined,
    })),
    statuses,
  });
});
app.get("/api/document/:id/:kind", async (q, r) => {
  if (!["Владелец", "Администратор"].includes(r.locals.user.role)) {
    fail(r, 403, "Нет доступа");
    return;
  }
  const kind = z.enum(["order", "act", "invoice"]).parse(q.params.kind);
  const j = await db.job.findUniqueOrThrow({
    where: { id: q.params.id },
    include: jobInclude,
  });
  const doc = new PDFDocument({ margin: 46 });
  const font = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "C:/Windows/Fonts/arial.ttf",
  ].find(existsSync);
  if (!font) throw Error("Не найден шрифт PDF");
  r.type("application/pdf");
  doc.pipe(r);
  doc
    .font(font)
    .fontSize(21)
    .text(
      {
        order: "Заказ-наряд",
        act: "Акт выполненных работ",
        invoice: "Счёт на оплату",
      }[kind] +
        " № " +
        j.number,
    )
    .moveDown()
    .fontSize(12)
    .text(
      j.car.client.name +
        " · " +
        j.car.plate +
        " · " +
        j.car.brand +
        " " +
        j.car.model,
    )
    .text("Мастер: " + j.master.name)
    .text("Пробег: " + j.km + " км")
    .text("Обращение: " + j.complaint)
    .moveDown();
  const lines = kind === "act" ? j.lines.filter((l) => l.done) : j.lines;
  for (const l of lines)
    doc.text(l.name + " — " + l.qty + " × " + l.price + " ₽");
  doc
    .moveDown()
    .text("Скидка: " + j.discount + "%")
    .text("Итого: " + sum(lines, j.discount) + " ₽")
    .moveDown()
    .text("Представитель сервиса __________________")
    .text("Клиент __________________");
  doc.end();
});
app.get("/api/report", async (q, r) => {
  if (r.locals.user.role !== "Владелец") {
    fail(r, 403, "Нет доступа");
    return;
  }
  const from = z.coerce.date().parse(q.query.from),
    end = z.coerce.date().parse(q.query.to);
  const to = new Date(+end + 86400000);
  if (from >= to) throw new Conflict("Проверьте период");
  const range = { gte: from, lt: to };
  const [payments, lines, jobs, slots, parts] = await Promise.all([
    db.payment.findMany({ where: { createdAt: range } }),
    db.line.findMany({
      where: { completedAt: range, serviceId: { not: null } },
      include: { job: { include: { master: true } } },
    }),
    db.job.findMany({ where: { createdAt: range }, include: { car: true } }),
    db.slot.findMany({ where: { start: { lt: to }, end: { gt: from } } }),
    db.part.findMany(),
  ]);
  const days: Record<string, number> = {},
    months: Record<string, number> = {},
    services: Record<string, number> = {},
    salary: Record<string, number> = {},
    bays: Record<string, number> = {};
  for (const p of payments) {
    const day = p.createdAt.toLocaleDateString("sv-SE", {
      timeZone: "Europe/Moscow",
    });
    days[day] = (days[day] || 0) + p.amount;
    months[day.slice(0, 7)] = (months[day.slice(0, 7)] || 0) + p.amount;
  }
  for (const l of lines) {
    services[l.name] = (services[l.name] || 0) + l.qty;
    const m = l.job.master;
    salary[m.name] =
      (salary[m.name] || 0) +
      Math.round(
        l.qty *
          (m.hourly
            ? (m.hourly * l.minutes) / 60
            : (((l.price * (100 - l.job.discount)) / 100) * m.rate) / 100),
      );
  }
  for (const s of slots)
    bays[s.bay] =
      (bays[s.bay] || 0) +
      (Math.min(+s.end, +to) - Math.max(+s.start, +from)) / 3600000;
  const gross = payments.reduce((s, p) => s + p.amount, 0),
    clients = new Set(jobs.map((j) => j.car.clientId));
  const report = {
    days,
    months,
    services,
    salary,
    bays,
    gross,
    average: Math.round(
      gross / (new Set(payments.map((p) => p.jobId)).size || 1),
    ),
    repeat: jobs.length - clients.size,
    parts: parts.map((p) => ({ name: p.name, stock: p.stock })),
  };
  if (q.query.xlsx) {
    const book = new Excel.Workbook();
    for (const [title, values] of Object.entries({
      Дни: days,
      Месяцы: months,
      Работы: services,
      Зарплата: salary,
      "Посты (ч)": bays,
      Остатки: Object.fromEntries(parts.map((p) => [p.name, p.stock])),
    })) {
      const sheet = book.addWorksheet(title);
      sheet.addRows(Object.entries(values));
      sheet.getColumn(1).width = 32;
    }
    r.attachment("service-report.xlsx");
    await book.xlsx.write(r);
    r.end();
  } else r.json(report);
});
const paths = Object.fromEntries(
  Object.entries(commands).map(([name, cmd]) => [
    "/api/do/" + name,
    {
      post: {
        summary: name,
        description: "Роли: " + ["Владелец", ...cmd.allowed].join(", "),
        responses: {
          200: { description: "Успешно" },
          409: { description: "Конфликт" },
        },
      },
    },
  ]),
);
app.use(
  "/api/docs",
  swagger.serve,
  swagger.setup({
    openapi: "3.0.3",
    info: { title: "Пост · API", version: "1.0" },
    paths,
  }),
);
app.use("/api", (_, r) => fail(r, 404, "Маршрут не найден"));
app.use(express.static("web/dist"));
app.get("/{*path}", (_, r) => r.sendFile(path.resolve("web/dist/index.html")));
app.use((e: unknown, _q: Request, r: Response, _n: NextFunction) => {
  if (e instanceof z.ZodError) {
    fail(
      r,
      400,
      "Проверьте поля: " + e.issues.map((i) => i.path.join(".")).join(", "),
    );
    return;
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    fail(
      r,
      e.code === "P2025" ? 404 : 409,
      e.code === "P2025"
        ? "Запись не найдена"
        : "Конфликт данных. Обновите страницу.",
    );
    return;
  }
  if (e instanceof Conflict) {
    fail(r, 409, e.message);
    return;
  }
  console.error(e instanceof Error ? e.name : "Ошибка");
  fail(r, 500, "Ошибка сервера");
});
app.listen(3080);
const deliver = () =>
  dispatch().catch(() => console.error("Не удалось обработать очередь"));
deliver();
setInterval(deliver, 15000).unref();
const background = () =>
  schedule().catch(() => console.error("Не удалось проверить напоминания"));
background();
setInterval(background, 3600000).unref();
