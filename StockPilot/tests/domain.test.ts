import test from "node:test";
import assert from "node:assert/strict";
import { dayKey, daysAgo, isLow, parsePrice, recordSale, restock, revenue, saveProduct, seedWorkspace } from "../src/domain.ts";

const now = new Date(2026, 11, 22, 12);

test("sample data covers the recent month and includes low stock", () => {
  const data = seedWorkspace(now);
  assert.equal(data.products.length, 6);
  assert.ok(data.products.some(isLow));
  assert.equal(data.sales[0].date, dayKey(now));
  assert.ok(data.sales.some(s => s.date === daysAgo(29, now)));
  assert.ok(revenue(data.sales) > 0);
});

test("recording a sale decreases stock and preserves the sale price", () => {
  const data = seedWorkspace(now);
  const next = recordSale(data, "p1", 3, "new-sale", dayKey(now));
  assert.equal(next.products[0].stock, data.products[0].stock - 3);
  assert.equal(next.sales[0].quantity, 3);
  assert.equal(next.sales[0].unitPrice, data.products[0].price);
  assert.equal(revenue(next.sales) - revenue(data.sales), 3 * data.products[0].price);
  assert.equal(data.products[0].stock, 38);
});

test("invalid sales leave the original workspace unchanged", () => {
  const data = seedWorkspace(now);
  assert.throws(() => recordSale(data, "p1", 999, "x", dayKey(now)), /enough stock/);
  assert.throws(() => recordSale(data, "p1", 0, "x", dayKey(now)), /positive/);
  assert.throws(() => recordSale(data, "missing", 1, "x", dayKey(now)), /Choose/);
  assert.equal(data.products[0].stock, 38);
});

test("restocking changes quantity without adding a sale", () => {
  const data = seedWorkspace(now);
  const next = restock(data, "p2", 10);
  assert.equal(next.products[1].stock, 17);
  assert.equal(isLow(next.products[1]), false);
  assert.equal(next.sales.length, data.sales.length);
  assert.throws(() => restock(data, "p2", -1));
});

test("product validation normalizes SKUs and rejects duplicates", () => {
  const data = seedWorkspace(now);
  const input = { name: "New item", sku: " sp-001 ", category: "Home", price: 1000, stock: 0, threshold: 2 };
  assert.throws(() => saveProduct(data, input, "new"), /SKU/);
  const next = saveProduct(data, { ...input, sku: " new-1 " }, "new");
  assert.equal(next.products.at(-1)?.sku, "NEW-1");
  assert.throws(() => saveProduct(data, { ...input, sku: "new", price: NaN }, "new"));
});

test("prices use integer cents", () => {
  assert.equal(parsePrice("12.34"), 1234);
  assert.equal(parsePrice("10"), 1000);
  assert.ok(Number.isNaN(parsePrice("12.345")));
  assert.ok(Number.isNaN(parsePrice("-3")));
});
