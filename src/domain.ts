export const statuses = [
  "Новый",
  "Диагностика",
  "Согласование",
  "В работе",
  "Ожидает запчасти",
  "Готов",
  "Выдан",
  "Закрыт",
];
export class Conflict extends Error {}
export function sum(lines: { qty: number; price: number }[], discount: number) {
  return Math.round(
    (lines.reduce((s, l) => s + l.qty * l.price, 0) * (100 - discount)) / 100,
  );
}
export function reserve(stock: number, reserved: number, qty: number) {
  if (qty < 1 || stock - reserved < qty)
    throw new Conflict("Недостаточно свободного остатка");
  return reserved + qty;
}
export function consume(stock: number, reserved: number, qty: number) {
  if (qty < 1 || reserved < qty || stock < qty)
    throw new Conflict("Ошибка резерва");
  return { stock: stock - qty, reserved: reserved - qty };
}
export function overlaps(
  start: Date,
  end: Date,
  otherStart: Date,
  otherEnd: Date,
) {
  return start < otherEnd && end > otherStart;
}
export const roles = [
  "Владелец",
  "Администратор",
  "Мастер",
  "Кладовщик",
] as const;
