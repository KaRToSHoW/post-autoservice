import test from "node:test";
import assert from "node:assert/strict";
import { sum, reserve, consume, overlaps } from "./domain";
test("скидка и количество", () =>
  assert.equal(
    sum(
      [
        { qty: 2, price: 1500 },
        { qty: 1, price: 300 },
      ],
      10,
    ),
    2970,
  ));
test("резерв и списание", () => {
  assert.equal(reserve(5, 2, 2), 4);
  assert.deepEqual(consume(5, 4, 2), { stock: 3, reserved: 2 });
  assert.throws(() => reserve(5, 4, 2));
  assert.throws(() => consume(5, 1, 2));
});
test("соседние и пересекающиеся интервалы", () => {
  const d = (n: number) => new Date(n);
  assert.equal(overlaps(d(1), d(4), d(4), d(9)), false);
  assert.equal(overlaps(d(1), d(6), d(4), d(9)), true);
});
