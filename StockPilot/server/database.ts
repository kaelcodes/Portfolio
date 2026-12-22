import { DatabaseSync } from "node:sqlite";
import { applyCommand, type Command } from "../src/commands.ts";
import { seedWorkspace, type Product, type Sale, type Workspace } from "../src/domain.ts";

export function openDatabase(filename: string) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY, sku TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      category TEXT NOT NULL, price INTEGER NOT NULL, stock INTEGER NOT NULL, threshold INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sales (
      id TEXT PRIMARY KEY, productId TEXT NOT NULL REFERENCES products(id),
      productName TEXT NOT NULL, sku TEXT NOT NULL, quantity INTEGER NOT NULL,
      unitPrice INTEGER NOT NULL, date TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  const insertProduct = db.prepare("INSERT INTO products VALUES (?, ?, ?, ?, ?, ?, ?)");
  const insertSale = db.prepare("INSERT INTO sales VALUES (?, ?, ?, ?, ?, ?, ?)");
  const updateProduct = db.prepare("UPDATE products SET sku = ?, name = ?, category = ?, price = ?, stock = ?, threshold = ? WHERE id = ?");
  const updateStock = db.prepare("UPDATE products SET stock = ? WHERE id = ?");
  const listProducts = db.prepare("SELECT * FROM products ORDER BY rowid");
  const listSales = db.prepare("SELECT * FROM sales ORDER BY rowid DESC");
  function read(): Workspace {
    return { products: listProducts.all() as Product[], sales: listSales.all() as Sale[] };
  }
  function write(data: Workspace) {
    db.exec("DELETE FROM sales; DELETE FROM products;");
    for (const p of data.products) insertProduct.run(p.id, p.sku, p.name, p.category, p.price, p.stock, p.threshold);
    for (const s of [...data.sales].reverse()) {
      insertSale.run(s.id, s.productId, s.productName, s.sku, s.quantity, s.unitPrice, s.date);
    }
  }
  if (!db.prepare("SELECT value FROM settings WHERE key = 'initialized'").get()) {
    db.exec("BEGIN IMMEDIATE");
    try {
      write(seedWorkspace());
      db.prepare("INSERT INTO settings VALUES ('initialized', '1')").run();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function execute(command: Command): Workspace {
    db.exec("BEGIN IMMEDIATE");
    try {
      const next = applyCommand(read(), command);
      if (command.type === "reset") {
        write(next);
      } else if (command.type === "product") {
        const p = next.products.find(item => item.id === command.id)!;
        if (updateProduct.run(p.sku, p.name, p.category, p.price, p.stock, p.threshold, p.id).changes === 0) {
          insertProduct.run(p.id, p.sku, p.name, p.category, p.price, p.stock, p.threshold);
        }
      } else {
        const p = next.products.find(item => item.id === command.productId)!;
        updateStock.run(p.stock, p.id);
        if (command.type === "sale") {
          const s = next.sales[0];
          insertSale.run(s.id, s.productId, s.productName, s.sku, s.quantity, s.unitPrice, s.date);
        }
      }
      db.exec("COMMIT");
      return next;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return { read, execute, close: () => db.close() };
}
