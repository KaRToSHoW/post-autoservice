import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  useLocation,
  useNavigate,
  Link,
} from "react-router-dom";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { z } from "zod";
import {
  call,
  clear,
  download,
  rub,
  localDay,
  type State,
  type Job,
  type Item,
  type Slot,
} from "./api";
import "./style.css";
const qc = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true } },
});
type Field = [string, string, string?, [string, string][]?];
type FormDef = {
  title: string;
  cmd: string;
  fields: Field[];
  base?: Record<string, unknown>;
};
const opts = (a: Item[]): [string, string][] => a.map((v) => [v.id, v.name]);
const choices = (a: string[]): [string, string][] => a.map((v) => [v, v]);
const dateText = (s: string) =>
  new Date(s).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
function Form({
  def,
  close,
  done,
}: {
  def: FormDef;
  close: () => void;
  done: (s: string) => void;
}) {
  const [error, E] = useState(""),
    [busy, B] = useState(false);
  return (
    <dialog open>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          B(true);
          E("");
          try {
            const d: Record<string, unknown> = { ...def.base };
            for (const [k, v] of new FormData(e.currentTarget)) {
              if (v instanceof File) {
                if (v.size) {
                  if (v.size > 1600000)
                    throw Error("Фото должно быть меньше 1,6 МБ");
                  d[k] = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result));
                    reader.onerror = reject;
                    reader.readAsDataURL(v);
                  });
                }
              } else if (v !== "") d[k] = v;
            }
            for (const key of ["start", "due"])
              if (d[key]) d[key] = new Date(String(d[key])).toISOString();
            if (d.phone)
              d.phone = z
                .string()
                .regex(/^\+7\d{10}$/, "Формат телефона +79991234567")
                .parse(String(d.phone).replace(/[ ()-]/g, ""));
            const r = await call("do/" + def.cmd, d);
            done(r.data?.link || "Сохранено");
            close();
          } catch (e) {
            E(e instanceof Error ? e.message : "Ошибка");
          } finally {
            B(false);
          }
        }}
      >
        <h2>{def.title}</h2>
        {def.fields.map(([k, label, type, list]) => (
          <label key={k}>
            {label}
            {list ? (
              <span className="select-field"><select
                name={k}
                required
                defaultValue={String(def.base?.[k] || "")}
              >
                <option value="">Выберите</option>
                {list.map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg></span>
            ) : (
              <input
                name={k}
                type={type || "text"}
                required={!["photo", "vin", "year"].includes(k)}
                accept={
                  type === "file"
                    ? "image/jpeg,image/png,image/webp"
                    : undefined
                }
                defaultValue={
                  type === "file" ? undefined : String(def.base?.[k] ?? "")
                }
              />
            )}
          </label>
        ))}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={close}>
            Отмена
          </button>
          <button disabled={busy} className="primary">
            Сохранить
          </button>
        </footer>
      </form>
    </dialog>
  );
}
function Login({ done }: { done: () => void }) {
  const [err, E] = useState("");
  return (
    <main className="login">
      <div className="logo">
        П<span>О</span>СТ
      </div>
      <h1>Рабочее место</h1>
      <p>Войдите под своей учётной записью сервиса.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await call(
              "session/login",
              Object.fromEntries(new FormData(e.currentTarget)),
            );
            done();
          } catch (e) {
            E(String(e));
          }
        }}
      >
        <label>
          Рабочая почта
          <input type="email" name="email" required autoComplete="username" />
        </label>
        <label>
          Пароль
          <input
            type="password"
            name="password"
            required
            autoComplete="current-password"
          />
        </label>
        <button className="primary">Войти</button>
        <output>{err}</output>
      </form>
    </main>
  );
}
function PublicEstimate({ token }: { token: string }) {
  const q = useQuery({
    queryKey: ["estimate", token],
    queryFn: () => call("estimate/" + token),
  });
  const [msg, M] = useState("");
  return (
    <main className="login">
      <h1>Смета {q.data && "№ " + q.data.number}</h1>
      {q.data?.lines.map(
        (l: { name: string; price: number; qty: number }, i: number) => (
          <p key={i}>
            {l.name} · {l.qty} × {rub(l.price)}
          </p>
        ),
      )}
      {q.data && <h2>{rub(q.data.total)}</h2>}
      {q.data &&
        !q.data.decision &&
        !msg &&
        ["accepted", "declined"].map((v, i) => (
          <button
            key={v}
            onClick={async () => {
              try {
                await call("estimate/" + token, { decision: v });
                M("Ваш ответ передан в сервис");
              } catch (e) {
                M(String(e));
              }
            }}
          >
            {i ? "Отклонить" : "Согласовать"}
          </button>
        ))}
      <p>
        {msg || (q.data?.decision ? "Ответ зарегистрирован" : q.error?.message)}
      </p>
    </main>
  );
}
function Analytics() {
  const today = localDay(new Date());
  const [from, F] = useState(today.slice(0, 7) + "-01"),
    [to, T] = useState(today);
  const url = "report?from=" + from + "&to=" + to;
  const q = useQuery({
    queryKey: [url],
    queryFn: () => call(url),
    enabled: !!from && !!to && from <= to,
  });
  const [err, E] = useState("");
  return (
    <div className="analytics">
      <div className="report-period">
        <label>
          Начало периода
          <input type="date" value={from} onChange={(e) => F(e.target.value)} />
        </label>
        <label>
          Конец периода
          <input type="date" value={to} onChange={(e) => T(e.target.value)} />
        </label>
        <button disabled={!q.data || from > to}
          onClick={() =>
            download(url + "&xlsx=1", "Отчёт.xlsx").catch((e) => E(String(e)))
          }
        >
          Скачать Excel
        </button>
      </div>
      {from && to && from > to ? "Начало периода должно быть раньше окончания." : err || q.error?.message}
      {q.data && (
        <>
          <dl className="report-totals"><div><dt>Выручка</dt><dd>{rub(q.data.gross)}</dd></div><div><dt>Средняя оплата за наряд</dt><dd>{rub(q.data.average)}</dd></div><div><dt>Повторные обращения</dt><dd>{q.data.repeat}</dd></div></dl>
          {["days","months","services","salary","bays"].every(k => !Object.keys(q.data[k]).length) && <p className="report-empty">За выбранный период операций нет. Выберите другие даты, чтобы посмотреть отчёт.</p>}
          {Object.entries({
            days: "Выручка по дням",
            months: "По месяцам",
            services: "Выполненные услуги",
            salary: "Начисления мастерам, ₽",
            bays: "Занятость постов, ч",
          }).filter(([k]) => Object.keys(q.data[k]).length).map(([k, n]) => (
            <section key={k}>
              <h3>{n}</h3>
              {Object.keys(q.data[k]).length ? (
                <ResponsiveContainer width="100%" height={160}>
                  <BarChart
                    data={Object.entries(q.data[k]).map(([name, value]) => ({
                      name,
                      value,
                    }))}
                  >
                    <XAxis dataKey="name" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="value" fill="var(--accent)" />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <p>За период данных нет</p>
              )}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
function NavIcon({section}:{section:string}) {
  const paths:Record<string,string>={home:"M3 3h7v7H3z M14 3h7v4h-7z M14 11h7v10h-7z M3 14h7v7H3z",jobs:"M6 4h12v17H6z M9 9h6m-6 4h6m-6 4h4",calendar:"M3 6h18v15H3z M7 3v6m10-6v6M3 11h18",clients:"M8 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-6 9v-2a6 6 0 0 1 12 0v2m2-14h6m-6 5h6m-6 5h4",stock:"m3 7 9-5 9 5v10l-9 5-9-5z m0 0 9 5 9-5m-9 5v10",reports:"M3 3v18h18M7 17v-6m5 6V7m5 10V4",settings:"M3 6h8m5 0h5M3 17h3m5 0h10 M11 3h5v6h-5z M6 14h5v6H6z"};
  return <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><path d={paths[section]}/></svg>
}
function LiftDrawing(){
 return <svg className="lift" viewBox="0 0 300 94" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><g className="vehicle"><path d="M25 51l4-13 28-5 29-19q5-4 18-4h52q10 0 25 10l20 13 40 6q12 2 15 13l1 7h-21a19 19 0 0 0-38 0H93a19 19 0 0 0-38 0H28z M73 32l24-17h27v18zm58-17h23q11 0 32 18h-55z M108 40h8m36 0h8M30 43l18-3m191 5 12 2"/><circle cx="74" cy="58" r="13"/><circle cx="217" cy="58" r="13"/><circle cx="74" cy="58" r="5"/><circle cx="217" cy="58" r="5"/></g><path d="M14 74h260m-199 3 88 12m48-12-85 12M54 91h181" opacity=".6"/></svg>
}
function Desk() {
  const query = useQueryClient(),
    q = useQuery<State>({
      queryKey: ["desk"],
      queryFn: () => call("state"),
      refetchInterval: 60000,
    });
  const route = useLocation().pathname.slice(1) || "home",
    nav = useNavigate();
  const [form, F] = useState<FormDef | null>(null),
    [msg, M] = useState(""),
    [needle, N] = useState(""),
    [current, J] = useState(""),
    [day, D] = useState(localDay(new Date())),
    [dark, K] = useState(localStorage.getItem("theme") === "dark"),
    [page, P] = useState(0),
    [sort, S] = useState(false);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        document.querySelector<HTMLInputElement>("#search")?.focus();
      }
      if (e.key === "Escape") {
        F(null);
        J("");
        N("");
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);
  useEffect(() => {
    P(0);
  }, [route, needle]);
  if (q.isPending)
    return <main className="login skeleton">Загружаем рабочее место…</main>;
  if (!q.data) return <Login done={() => q.refetch()} />;
  const s = q.data,
    owner = s.user.role === "Владелец",
    desk = owner || s.user.role === "Администратор",
    store = owner || s.user.role === "Кладовщик",
    work = desk || s.user.role === "Мастер";
  const success = (m: string) => {
    M(m);
    query.invalidateQueries({ queryKey: ["desk"] });
  };
  const send = async (cmd: string, d: unknown) => {
    try {
      const r = await call("do/" + cmd, d);
      success(r.data?.link || "Сохранено");
    } catch (e) {
      M(String(e));
    }
  };
  const select = (
    key: string,
    label: string,
    list: [string, string][],
  ): Field => [key, label, "", list];
  const cars: [string, string][] = s.cars.map((c) => [
    c.id,
    c.plate + " · " + c.brand + " " + c.model,
  ]);
  const master = select(
      "masterId",
      "Мастер",
      opts(s.masters.filter((m) => m.role === "Мастер")),
    ),
    car = select("carId", "Автомобиль", cars),
    part = select("partId", "Запчасть", opts(s.parts));
  const show = (
    title: string,
    cmd: string,
    fields: Field[],
    base?: Record<string, unknown>,
  ) => F({ title, cmd, fields, base });
  const button = (
    title: string,
    cmd: string,
    fields: Field[],
    base?: Record<string, unknown>,
  ) => <button onClick={() => show(title, cmd, fields, base)}>{title}</button>;
  const intake = (slot?: Slot) =>
    button(
      "Принять автомобиль",
      "job",
      [
        car,
        master,
        ["km", "Пробег, км", "number"],
        ["complaint", "Жалобы клиента"],
        ["photo", "Фото повреждений", "file"],
      ],
      slot
        ? {
            slotId: slot.id,
            carId: slot.carId,
            masterId: slot.masterId,
            km: slot.car.km,
          }
        : {},
    );
  const booking = () =>
    button(
      "Новая запись",
      "slot",
      [
        car,
        master,
        ["bay", "Пост"],
        ["start", "Начало", "datetime-local"],
        ["minutes", "Длительность, мин", "number"],
      ],
      { minutes: 60 },
    );
  const links = Object.entries({
    home: "Сводка",
    ...(work ? { jobs: "Заказ-наряды" } : {}),
    ...(desk ? { calendar: "Календарь", clients: "Клиенты и авто" } : {}),
    ...(store ? { stock: "Склад" } : {}),
    ...(owner ? { reports: "Аналитика", settings: "Управление" } : {}),
  });
  const card = (j: Job) => (
    <button key={j.id} className="ticket" onClick={() => J(j.id)}>
      <small className="ticket-head">Наряд № {j.number}<i>{s.statuses[j.status]}</i></small>
      <strong>{j.car}</strong>
      <span>
        {j.plate} · {j.master}
      </span>
      <p>{j.complaint}</p>
    </button>
  );
  const j = s.jobs.find((o) => o.id === current);
  const schedule = s.slots.filter((v) => localDay(new Date(v.start)) === day);
  function rows(headers: string[], values: (string | number)[][]) {
    const filtered = values.filter((row) =>
      row.join(" ").toLowerCase().includes(needle.toLowerCase()),
    );
    if (sort)
      filtered.sort((a, b) => String(a[0]).localeCompare(String(b[0]), "ru"));
    const p = Math.min(page, Math.max(0, Math.ceil(filtered.length / 12) - 1));
    return (
      <section className="sheet">
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th key={h}>
                    {i ? h : <button onClick={() => S(!sort)}>{h} ↕</button>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.slice(p * 12, p * 12 + 12).map((row, i) => (
                <tr key={i}>
                  {row.map((v, k) => (
                    <td key={k}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && <p>Записей пока нет</p>}
        {filtered.length > 12 && (
          <footer>
            <button disabled={!p} onClick={() => P(p - 1)}>
              Назад
            </button>
            {p + 1}
            <button
              disabled={(p + 1) * 12 >= filtered.length}
              onClick={() => P(p + 1)}
            >
              Далее
            </button>
          </footer>
        )}
      </section>
    );
  }
  return (
    <div className="layout" onDragEnd={e=>e.currentTarget.querySelectorAll(".drop-target").forEach(el=>el.classList.remove("drop-target"))}>
      <aside>
        <div className="logo">
          П<span>О</span>СТ
        </div>
        <small>Управление сервисом</small>
        <nav>
          {links.map(([key, title]) => (
            <Link
              className={route === key ? "active" : ""}
              key={key}
              to={"/" + key}
              onClick={() => {
                J("");
                N("");
              }}
            >
              <NavIcon section={key}/>{title}
            </Link>
          ))}
        </nav>
        <div className="identity">
          {s.user.name}
          <small>{s.user.role}</small>
          <button onClick={() => K(!dark)}>Сменить тему</button>
          <button
            onClick={async () => {
              await call("session/logout", {});
              clear();
              query.clear();
              nav("/");
            }}
          >
            Выйти
          </button>
        </div>
      </aside>
      <main>
        <header>
          <span>
            {new Date().toLocaleDateString("ru-RU", {
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
          </span>
          <input
            id="search"
            placeholder="Поиск · Ctrl K"
            aria-label="Глобальный поиск"
            value={needle}
            onChange={(e) => N(e.target.value)}
          />
        </header>
        {needle && (
          <section>
            <h3>Результаты поиска</h3>
            {s.jobs
              .filter((j) =>
                [j.number, j.car, j.client, j.plate]
                  .join(" ")
                  .toLowerCase()
                  .includes(needle.toLowerCase()),
              )
              .map(card)}
            {s.clients
              .filter((c) =>
                (
                  c.name +
                  c.phone +
                  s.cars
                    .filter((v) => v.clientId === c.id)
                    .map((v) => v.plate)
                    .join("")
                )
                  .toLowerCase()
                  .includes(needle.toLowerCase()),
              )
              .map((c) => (
                <p key={c.id}>
                  {c.name} · {c.phone}
                </p>
              ))}
          </section>
        )}
        <div className="page-title" key={route}><h1>{route === "home" ? "Сводка смены" : links.find(([k]) => k === route)?.[1] || "Рабочее место"}</h1>{route==="home" && <LiftDrawing/>}</div>
        {msg && (
          <div className="toast" role="status">
            {msg.startsWith("http") ? (
              <a href={msg} target="_blank" rel="noreferrer">
                Открыть ссылку для клиента
              </a>
            ) : (
              msg
            )}
            <button onClick={() => M("")} aria-label="Закрыть сообщение">
              ×
            </button>
          </div>
        )}
        {route === "home" && (
          <>
            <div className="metrics">
              {(desk
                ? [
                    [
                      "Записей сегодня",
                      s.slots.filter(
                        (a) =>
                          localDay(new Date(a.start)) === localDay(new Date()),
                      ).length,
                    ],
                    ["В работе", s.jobs.filter((j) => j.status === 3).length],
                    ["К выдаче", s.jobs.filter((j) => j.status === 5).length],
                    [
                      "Мало на складе",
                      s.parts.filter((p) => p.stock - p.reserved <= p.minimum)
                        .length,
                    ],
                  ]
                : work
                  ? [["Мои наряды", s.jobs.length]]
                  : [["Позиций на складе", s.parts.length]]
              ).map(([n, v]) => (
                <section key={n}>
                  <small>{n}</small>
                  <strong>{v}</strong>
                </section>
              ))}
            </div>
            {desk && (
              <div className="tools">
                {booking()}
                {intake()}
              </div>
            )}
            {desk && (
              <>
                <h2>Сегодня в расписании</h2>
                {rows(
                  ["Время", "Автомобиль", "Пост"],
                  s.slots
                    .filter(
                      (v) =>
                        localDay(new Date(v.start)) === localDay(new Date()),
                    )
                    .map((v) => [dateText(v.start), v.car.plate, v.bay]),
                )}
              </>
            )}
            {work && (
              <>
                <h2>Открытые наряды</h2>
                <div className="tiles">
                  {s.jobs.filter((j) => j.status < 7).map(card)}
                </div>
              </>
            )}
            {(desk || store) && (
              <>
                <h2>Пополнить склад</h2>
                {rows(
                  ["Запчасть", "Свободно"],
                  s.parts
                    .filter((p) => p.stock - p.reserved <= p.minimum)
                    .map((p) => [p.name, p.stock - p.reserved]),
                )}
              </>
            )}
          </>
        )}
        {route === "jobs" && work && (
          <>
            {desk && intake()}
            <div className="board">
              {s.statuses.map((n, i) => (
                <section key={n}>
                  <h3>{n}</h3>
                  {s.jobs.filter((j) => j.status === i).map(card)}
                </section>
              ))}
            </div>
          </>
        )}
        {route === "clients" && desk && (
          <>
            <div className="tools">
              {button("Добавить клиента", "client", [
                ["name", "Имя"],
                ["phone", "Телефон +7", "tel"],
              ])}
              {button(
                "Добавить авто",
                "car",
                [
                  select("clientId", "Клиент", opts(s.clients)),
                  ["plate", "Госномер"],
                  ["brand", "Марка"],
                  ["model", "Модель"],
                  ["year", "Год", "number"],
                  ["vin", "VIN"],
                  ["km", "Пробег", "number"],
                ],
                { km: 0 },
              )}
              {button("Назначить ТО", "maintenance", [
                car,
                ["due", "Дата ТО", "date"],
                ["dueKm", "Пробег ТО", "number"],
              ])}
            </div>
            {rows(
              ["Клиент", "Телефон", "Автомобили"],
              s.clients.map((c) => [
                c.name,
                c.phone,
                s.cars
                  .filter((v) => v.clientId === c.id)
                  .map((v) => v.plate + " " + v.brand + " " + v.model)
                  .join(", "),
              ]),
            )}
          </>
        )}
        {route === "calendar" && desk && (
          <>
            <div className="tools">
              {booking()}
              <input
                aria-label="День календаря"
                type="date"
                value={day}
                onChange={(e) => D(e.target.value)}
              />
            </div>
            {[
              ...new Set(["Пост 1", "Пост 2", ...s.slots.map((v) => v.bay)]),
            ].map((b) => (
              <section className="sheet" key={b}>
                <h2>{b}</h2>
                <div className="hours">
                  {Array.from({ length: 12 }, (_, i) => i + 8).map((h) => (
                    <div
                      key={h}
                      onDragOver={(e) => {e.preventDefault();e.currentTarget.classList.add("drop-target")}} onDragLeave={e=>e.currentTarget.classList.remove("drop-target")}
                      onDrop={(e) => { e.currentTarget.classList.remove("drop-target");
                        const a = s.slots.find(
                          (a) => a.id === e.dataTransfer.getData("text/plain"),
                        );
                        if (a)
                          send("slot", {
                            ...a,
                            bay: b,
                            start: new Date(
                              day + "T" + String(h).padStart(2, "0") + ":00",
                            ).toISOString(),
                            minutes:
                              (+new Date(a.end) - +new Date(a.start)) / 60000,
                          });
                      }}
                    >
                      {h}:00
                    </div>
                  ))}
                </div>
                {schedule
                  .filter((v) => v.bay === b)
                  .map((v) => (
                    <div
                      className="appointment"
                      key={v.id}
                      draggable
                      onDragStart={(e) =>
                        e.dataTransfer.setData("text/plain", v.id)
                      }
                    >
                      <b>
                        {dateText(v.start)} — {v.car.plate}
                      </b>{" "}
                      {v.master.name} {intake(v)}{" "}
                      {button(
                        "Перенести",
                        "slot",
                        [
                          car,
                          master,
                          ["bay", "Пост"],
                          ["start", "Начало", "datetime-local"],
                          ["minutes", "Минуты", "number"],
                        ],
                        {
                          id: v.id,
                          carId: v.carId,
                          masterId: v.masterId,
                          bay: b,
                          minutes:
                            (+new Date(v.end) - +new Date(v.start)) / 60000,
                        },
                      )}
                    </div>
                  ))}
              </section>
            ))}
          </>
        )}
        {route === "stock" && store && (
          <>
            <div className="tools">
              {button("Новая запчасть", "part", [
                ["name", "Название"],
                ["price", "Цена, ₽", "number"],
                ["minimum", "Минимум", "number"],
              ])}
              {button("Поставщик", "supplier", [["name", "Название"]])}
              {button("Приход", "receive", [
                part,
                select("supplierId", "Поставщик", opts(s.suppliers)),
                ["qty", "Количество", "number"],
                ["reference", "Накладная"],
              ])}
            </div>
            {rows(
              ["Деталь", "Остаток", "Резерв", "Минимум", "Цена"],
              s.parts.map((p) => [
                p.name,
                p.stock,
                p.reserved,
                p.minimum,
                rub(p.price),
              ]),
            )}
            <h2>Движения</h2>
            {rows(
              ["Запчасть", "Количество", "Основание"],
              s.moves.map((v) => [v.part.name, v.qty, v.reference]),
            )}
          </>
        )}
        {route === "reports" && owner && <Analytics />}
        {route === "settings" && owner && (
          <>
            <div className="tools">
              {button(
                "Сотрудник",
                "employee",
                [
                  ["name", "Имя"],
                  ["email", "Почта", "email"],
                  ["password", "Пароль от 12 символов", "password"],
                  select(
                    "role",
                    "Роль",
                    choices([
                      "Владелец",
                      "Администратор",
                      "Мастер",
                      "Кладовщик",
                    ]),
                  ),
                  ["rate", "Процент от работ", "number"],
                  ["hourly", "Ставка за час (0 = процент)", "number"],
                ],
                { rate: 35, hourly: 0 },
              )}
              {button("Добавить работу", "service", [
                ["name", "Название"],
                ["price", "Стоимость", "number"],
                ["minutes", "Норма, мин", "number"],
              ])}
            </div>
            {rows(
              ["Сотрудник", "Роль"],
              s.masters.map((m) => [m.name, m.role]),
            )}
            <h2>Уведомления</h2>
            {rows(
              ["Получатель", "Сообщение", "Доставка"],
              s.notices.map((n) => [n.recipient, n.message, n.state]),
            )}
            <h2>Журнал действий</h2>
            {rows(
              ["Дата", "Действие", "Объект"],
              s.audits.map((a) => [dateText(a.createdAt), a.action, a.entity]),
            )}
          </>
        )}
        {j && !form && (
          <dialog open className="order">
            <button className="x" onClick={() => J("")}>
              Закрыть
            </button>
            <small>ЗАКАЗ-НАРЯД № {j.number}</small>
            <h2>
              {j.car} · {j.plate}
            </h2>
            <p>
              {s.statuses[j.status]} · {j.master} · {j.km} км
            </p>
            <p>{j.complaint}</p>
            {j.photo && <img src={j.photo} alt="Повреждения при приёмке" />}
            <h3>Смета · {rub(j.total)}</h3>
            {j.lines.map((l) => (
              <div key={l.id} className="row">
                {l.name} · {l.qty} × {rub(l.price)}{" "}
                {l.done
                  ? "✓"
                  : j.status === 3 && (
                      <button
                        onClick={() =>
                          send("finish", { jobId: j.id, lineId: l.id })
                        }
                      >
                        Выполнено
                      </button>
                    )}
              </div>
            ))}
            <div className="tools">
              {desk && j.status <= 2 && (
                <>
                  {["service", "part"].map((kind, i) => (
                    <React.Fragment key={kind}>
                      {button(
                        i ? "Добавить деталь" : "Добавить работу",
                        "line",
                        [
                          select(
                            "itemId",
                            i ? "Деталь" : "Работа",
                            opts(i ? s.parts : s.services),
                          ),
                          ["qty", "Количество", "number"],
                        ],
                        { jobId: j.id, kind, qty: 1 },
                      )}
                    </React.Fragment>
                  ))}
                  {button(
                    "Скидка",
                    "discount",
                    [["percent", "Процент", "number"]],
                    { jobId: j.id },
                  )}
                </>
              )}
              {desk && j.status === 2 && (
                <button onClick={() => send("estimate", { jobId: j.id })}>
                  Ссылка на смету
                </button>
              )}
              {[[1], [2], [3], [4, 5], [3], [6], [7], []][j.status]
                .filter((n) => desk || n < 6)
                .map((n) => (
                  <button
                    key={n}
                    onClick={() => send("status", { jobId: j.id, status: n })}
                  >
                    {s.statuses[n]}
                  </button>
                ))}
            </div>
            {desk && (
              <>
                <p>
                  Оплачено {rub(j.paid || 0)} · Осталось{" "}
                  {rub(j.total - (j.paid || 0))}
                </p>
                {button(
                  "Принять оплату",
                  "payment",
                  [
                    ["amount", "Сумма", "number"],
                    select(
                      "method",
                      "Способ",
                      choices(["Наличные", "Карта", "Перевод"]),
                    ),
                  ],
                  { jobId: j.id, receipt: crypto.randomUUID() },
                )}
                <div className="tools">
                  {["order", "act", "invoice"].map((k, i) => (
                    <button
                      key={k}
                      onClick={() =>
                        download(
                          "document/" + j.id + "/" + k,
                          k + ".pdf",
                        ).catch((e) => M(String(e)))
                      }
                    >
                      {["Наряд PDF", "Акт PDF", "Счёт PDF"][i]}
                    </button>
                  ))}
                </div>
              </>
            )}
            <h3>История</h3>
            {j.history.map((h) => (
              <p key={h.id}>
                {s.statuses[h.status]} · {h.actor}
              </p>
            ))}
            {msg && <p role="status">{msg}</p>}
          </dialog>
        )}
        {form && <Form def={form} close={() => F(null)} done={success} />}
      </main>
    </div>
  );
}
function App() {
  const url = useLocation().pathname;
  return url.startsWith("/estimate/") ? (
    <PublicEstimate token={url.split("/")[2]} />
  ) : (
    <Desk />
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={qc}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
);



