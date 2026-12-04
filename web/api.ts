export type Item = { id: string; name: string };
export type User = Item & { role: string };
export type Car = {
  id: string;
  plate: string;
  brand: string;
  model: string;
  km: number;
  clientId: string;
};
export type Slot = {
  id: string;
  bay: string;
  start: string;
  end: string;
  masterId: string;
  carId: string;
  master: { name: string };
  car: Car;
};
export type Job = {
  id: string;
  number: number;
  car: string;
  plate: string;
  client?: string;
  master: string;
  complaint: string;
  km: number;
  photo?: string;
  status: number;
  decision?: string;
  total: number;
  paid?: number;
  lines: (Item & { price: number; qty: number; done: boolean })[];
  history: { id: string; status: number; actor: string }[];
};
export type State = {
  user: User;
  jobs: Job[];
  clients: (Item & { phone: string })[];
  cars: Car[];
  masters: User[];
  slots: Slot[];
  services: (Item & { price: number; minutes: number })[];
  parts: (Item & {
    stock: number;
    reserved: number;
    minimum: number;
    price: number;
  })[];
  suppliers: Item[];
  moves: { id: string; part: Item; qty: number; reference: string }[];
  notices: { id: string; recipient: string; message: string; state: string }[];
  audits: { id: string; action: string; createdAt: string; entity: string }[];
  statuses: string[];
};
let access = "";
let pending: Promise<boolean> | undefined;
export function clear() {
  access = "";
}
async function renew() {
  if (!pending)
    pending = fetch("/api/session/refresh", { method: "POST" })
      .then(async (r) => {
        if (r.ok) access = (await r.json()).access;
        return r.ok;
      })
      .finally(() => (pending = undefined));
  return pending;
}
export async function call(url: string, data?: unknown, blob = false) {
  const request = () =>
    fetch("/api/" + url, {
      method: data === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + access,
        "Content-Type": "application/json",
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  let res = await request();
  if (res.status === 401 && !url.startsWith("session") && (await renew()))
    res = await request();
  if (!res.ok) {
    const err = await res.json();
    throw Error(err.error || "Ошибка запроса");
  }
  if (blob) return res.blob();
  const result = await res.json();
  if (result.access) access = result.access;
  return result;
}
export async function download(url: string, name: string) {
  const b: Blob = await call(url, undefined, true);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(b);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const rub = (n: number) => n.toLocaleString("ru-RU") + " ₽";
export const localDay = (d: Date) => d.toLocaleDateString("sv-SE");
