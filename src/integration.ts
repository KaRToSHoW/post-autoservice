// Run inside a disposable app container against a separate PostgreSQL schema.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
if (!process.env.DATABASE_URL?.includes("schema=qa_"))
  throw Error("Для теста требуется изолированная схема qa_");
const port = "http://127.0.0.1:3080/api/";
const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
  stdio: "inherit",
});
try {
  for (let i = 0; i < 80; i++) {
    try {
      await fetch(port + "state");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  async function api(url: string, token = "", body?: unknown, status = 200) {
    const res = await fetch(port + url, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, status, url + " " + res.status);
    return res;
  }
  const login = async (name: string) =>
    (
      await (
        await api("session/login", "", {
          email: name + "@desk.local",
          password: process.env.SEED_PASSWORD,
        })
      ).json()
    ).access as string;
  const [admin, master, store, owner] = await Promise.all(
    ["admin", "master", "store", "owner"].map(login),
  );
  const state = async (t = admin) => (await api("state", t)).json();
  const s = await state();
  const cmd = async (n: string, d: unknown, t = admin, code = 200) =>
    (await (await api("do/" + n, t, d, code)).json()).data;
  await api("state", "", undefined, 401);
  await cmd("client", { name: "X", phone: "+79999999999" }, master, 403);
  const client = await cmd("client", {
    name: "Проверка",
    phone: "+79991112233",
  });
  const car = await cmd("car", {
    clientId: client.id,
    brand: "Тест",
    model: "Седан",
    plate: "Т001ТТ77",
    km: 2000,
  });
  const slotData = {
    carId: car.id,
    masterId: s.masters[0].id,
    bay: "Пост 1",
    start: new Date(Date.now() + 3600000).toISOString(),
    minutes: 45,
  };
  const parallel = await Promise.all(
    [0, 1].map(() =>
      fetch(port + "do/slot", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + admin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(slotData),
      }),
    ),
  );
  assert.deepEqual(parallel.map((r) => r.status).sort(), [200, 409]);
  const slot = (await parallel.find((r) => r.ok)!.json()).data;
  const j = await cmd("job", {
    slotId: slot.id,
    carId: car.id,
    masterId: slotData.masterId,
    complaint: "Проверка",
    km: 2005,
  });
  const part = s.parts[0],
    service = s.services[0];
  await cmd(
    "receive",
    {
      partId: part.id,
      supplierId: (await state(store)).suppliers[0].id,
      qty: 2,
      reference: "Тестовая накладная",
    },
    store,
  );
  const l1 = await cmd("line", {
    jobId: j.id,
    kind: "service",
    itemId: service.id,
    qty: 1,
  });
  const l2 = await cmd("line", {
    jobId: j.id,
    kind: "part",
    itemId: part.id,
    qty: 2,
  });
  await cmd("discount", { jobId: j.id, percent: 10 });
  const status = (n: number, t = admin, c = 200) =>
    cmd("status", { jobId: j.id, status: n }, t, c);
  await status(1);
  await status(2);
  await status(3, admin, 409);
  const { link } = await cmd("estimate", { jobId: j.id });
  const endpoint = "estimate/" + link.split("/").pop();
  const quote = await (await api(endpoint)).json();
  assert.equal(quote.total, Math.round((part.price * 2 + service.price) * 0.9));
  await api(endpoint, "", { decision: "accepted" });
  await status(3);
  await cmd("finish", { jobId: j.id, lineId: l1.id }, master);
  await cmd("finish", { jobId: j.id, lineId: l2.id }, master);
  await cmd("finish", { jobId: j.id, lineId: l2.id }, master, 409);
  await status(5);
  await status(6);
  await status(7, admin, 409);
  const payment = {
    jobId: j.id,
    amount: 1,
    method: "Карта",
    receipt: randomUUID(),
  };
  await cmd("payment", payment);
  await cmd("payment", payment);
  await cmd("payment", {
    ...payment,
    amount: quote.total - 1,
    receipt: randomUUID(),
  });
  await status(7);
  const updated = await state();
  assert.equal(updated.parts[0].stock, part.stock);
  assert.equal(updated.parts[0].reserved, 0);
  assert.equal(
    updated.jobs.find((v: { id: string }) => v.id === j.id).paid,
    quote.total,
  );
  for (const kind of ["order", "act", "invoice"])
    assert.equal(
      (await (await api("document/" + j.id + "/" + kind, admin)).text()).slice(
        0,
        4,
      ),
      "%PDF",
    );
  const report = "report?from=2020-01-01&to=2099-12-31";
  await api(report, admin, undefined, 403);
  assert.equal((await (await api(report, owner)).json()).gross, quote.total);
  assert.equal(
    Buffer.from(await (await api(report + "&xlsx=1", owner)).arrayBuffer())
      .subarray(0, 2)
      .toString(),
    "PK",
  );
  console.log(
    "Проверены 4 роли, конкурентная запись, приёмка, смета, склад, история, оплаты, PDF и Excel.",
  );
} finally {
  server.kill();
}
