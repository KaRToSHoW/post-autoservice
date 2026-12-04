import bcrypt from "bcryptjs";
import { db } from "./repository";
import { roles } from "./domain";
if (!process.env.SEED_PASSWORD || process.env.SEED_PASSWORD.length < 12)
  throw Error("SEED_PASSWORD: минимум 12 символов");
const hash = await bcrypt.hash(process.env.SEED_PASSWORD, 12);
await db.$transaction(async (t) => {
  const users = [];
  for (const [i, role] of roles.entries()) {
    let email = ["owner", "admin", "master", "store"][i] + "@desk.local";
    users.push(
      await t.employee.upsert({
        where: { email },
        update: {},
        create: {
          email,
          role,
          name: ["Руководитель", "Приёмщик", "Алексей Орлов", "Кладовщик"][i],
          hash,
        },
      }),
    );
  }
  for (const [name, price, minutes] of [
    ["Диагностика ходовой", 1800, 45],
    ["Замена масла", 1500, 45],
    ["Замена тормозных колодок", 3200, 90],
  ] as const)
    await t.service.upsert({
      where: { name },
      update: {},
      create: { name, price, minutes },
    });
  await t.part.upsert({
    where: { name: "Масляный фильтр" },
    update: {},
    create: { name: "Масляный фильтр", price: 850, stock: 12, minimum: 3 },
  });
  await t.supplier.upsert({
    where: { name: "Склад запчастей" },
    update: {},
    create: { name: "Склад запчастей" },
  });
  const c = await t.client.upsert({
    where: { phone: "+79990000001" },
    update: {},
    create: { name: "Ирина Соколова", phone: "+79990000001" },
  });
  const car = await t.car.upsert({
    where: { plate: "А001АА77" },
    update: {},
    create: {
      clientId: c.id,
      plate: "А001АА77",
      brand: "Škoda",
      model: "Octavia",
      km: 84000,
    },
  });
  if (!(await t.job.count({ where: { carId: car.id } })))
    await t.job.create({
      data: {
        carId: car.id,
        masterId: users[2].id,
        complaint: "Стук в передней подвеске",
        km: 84000,
        history: { create: { actor: "Приёмка", status: 0 } },
      },
    });
});
await db.$disconnect();
