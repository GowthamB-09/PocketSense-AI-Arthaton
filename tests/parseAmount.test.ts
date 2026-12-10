import test from "node:test";
import assert from "node:assert/strict";
import { parseAmount } from "@/lib/ai/parseAmount";

test("parseAmount handles ₹, Rs, rupees, 5k, 1.5 lakh, and 3,000 commas", () => {
  assert.deepEqual(parseAmount("₹3,000").amounts, [3000]);
  assert.deepEqual(parseAmount("Rs 4500 sneakers").amounts, [4500]);
  assert.deepEqual(parseAmount("spend 5 rupees").amounts, [5]);
  assert.deepEqual(parseAmount("Can I buy a 5k jacket?").amounts, [5000]);
  assert.deepEqual(parseAmount("1.5 lakh ka laptop lena hai").amounts, [150000]);
  assert.deepEqual(parseAmount("INR 1,50,000").amounts, [150000]);
});

test("parseAmount treats numbers before day/days/week/din/hafte as time periods, not money", () => {
  const q1 = parseAmount("how much can I spend in 5 days?");
  assert.deepEqual(q1.amounts, []);
  assert.deepEqual(q1.timePeriodsInDays, [5]);

  const q2 = parseAmount("5 din mein kitna kharch kar sakta hu?");
  assert.deepEqual(q2.amounts, []);
  assert.deepEqual(q2.timePeriodsInDays, [5]);

  const q3 = parseAmount("2 hafte ka budget batao");
  assert.deepEqual(q3.amounts, []);
  assert.deepEqual(q3.timePeriodsInDays, [14]);

  const q4 = parseAmount("1 week meal plan");
  assert.deepEqual(q4.amounts, []);
  assert.deepEqual(q4.timePeriodsInDays, [7]);

  const mixed = parseAmount("5 din mein 2k kharch karu kya?");
  assert.deepEqual(mixed.amounts, [2000]);
  assert.deepEqual(mixed.timePeriodsInDays, [5]);
});

test("parseAmount returns ALL money candidates, not just the first", () => {
  const res1 = parseAmount("Compare ₹3,000 shoes vs 5k boots vs 1.5 lakh bike");
  assert.deepEqual(res1.amounts, [3000, 5000, 150000]);
  assert.equal(res1.primaryAmount, 3000);

  const res2 = parseAmount("Should I spend 1,200 rupees or Rs 2,500 on dinner?");
  assert.deepEqual(res2.amounts, [1200, 2500]);

  const res3 = parseAmount("2 weeks mein ₹1,500 food ya 4k party");
  assert.deepEqual(res3.amounts, [1500, 4000]);
  assert.deepEqual(res3.timePeriodsInDays, [14]);
});

test("parseAmount assigns roles (price, percent, time_period, quantity, budget_cap, unknown) & computes discount", () => {
  const d1 = parseAmount("40 percent discount on dress 1500 can I buy it");
  assert.deepEqual(
    d1.items.map((x) => ({ value: x.value, role: x.role })),
    [
      { value: 40, role: "percent" },
      { value: 1500, role: "price" },
    ]
  );
  assert.equal(d1.discount?.statedPrice, 1500);
  assert.equal(d1.discount?.discountPercent, 40);
  assert.equal(d1.discount?.finalPrice, 900);

  const d2 = parseAmount("Can I get 25 off on 2 shirts for ₹2,000 in 3 days?");
  assert.deepEqual(
    d2.items.map((x) => ({ value: x.value, role: x.role })),
    [
      { value: 25, role: "percent" },
      { value: 2, role: "quantity" },
      { value: 2000, role: "price" },
      { value: 3, role: "time_period" },
    ]
  );

  const cap = parseAmount("gifts for X in 5k");
  assert.deepEqual(
    cap.items.map((x) => ({ value: x.value, role: x.role })),
    [{ value: 5000, role: "budget_cap" }]
  );

  const unk = parseAmount("item code 42");
  assert.deepEqual(
    unk.items.map((x) => ({ value: x.value, role: x.role })),
    [{ value: 42, role: "unknown" }]
  );
});
