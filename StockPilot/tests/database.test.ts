import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../server/database.ts";
import { dayKey } from "../src/domain.ts";

test("SQL transactions persist sales and stock together", () => {
  const dir = mkdtempSync(join(tmpdir(), "stockpilot-test-"));
  const file = join(dir, "test.sqlite");
  let db = openDatabase(file);
  try {
    const original = db.read();
    const next = db.execute({ type: "sale", productId: "p1", quantity: 2, id: "test-sale", date: dayKey(new Date()) });
    assert.equal(next.products[0].stock, original.products[0].stock - 2);
    assert.equal(db.read().sales[0].id, "test-sale");
    assert.throws(() => db.execute({ type: "sale", productId: "p1", quantity: 99999, id: "invalid", date: dayKey(new Date()) }));
    assert.equal(db.read().products[0].stock, next.products[0].stock);
    db.close();
    db = openDatabase(file);
    assert.equal(db.read().sales[0].id, "test-sale");
    assert.equal(db.read().products[0].stock, next.products[0].stock);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SQL supports product edits, restocking, and reset", () => {
  const db = openDatabase(":memory:");
  try {
    const input = { name: "Desk Lamp", sku: "LAMP-1", category: "Home", price: 85000, stock: 3, threshold: 2 };
    db.execute({ type: "product", id: "lamp", input });
    db.execute({ type: "product", id: "lamp", input: { ...input, name: "Reading Lamp" } });
    db.execute({ type: "restock", productId: "lamp", quantity: 4 });
    const lamp = db.read().products.find(p => p.id === "lamp");
    assert.equal(lamp?.name, "Reading Lamp");
    assert.equal(lamp?.stock, 7);
    db.execute({ type: "reset" });
    assert.equal(db.read().products.some(p => p.id === "lamp"), false);
  } finally {
    db.close();
  }
});
