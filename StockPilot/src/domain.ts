export type Product = {
  id: string;
  sku: string;
  name: string;
  category: string;
  price: number;
  stock: number;
  threshold: number;
};

export type Sale = {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  date: string;
};

export type Workspace = { products: Product[]; sales: Sale[] };
export type ProductInput = Omit<Product, "id">;

export function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function daysAgo(days: number, now = new Date()): string {
  const date = new Date(now);
  date.setDate(date.getDate() - days);
  return dayKey(date);
}

export const money = (cents: number): string =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 2 }).format(cents / 100);

export function parsePrice(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) return NaN;
  return Math.round(Number(value) * 100);
}

function whole(value: number, minimum: number): boolean {
  return Number.isSafeInteger(value) && value >= minimum && value <= 1_000_000;
}

export function saveProduct(state: Workspace, input: ProductInput, id: string): Workspace {
  const product = { ...input, name: input.name.trim(), sku: input.sku.trim().toUpperCase(), category: input.category.trim(), id };
  if (!product.name || !product.sku || !product.category) throw new Error("Enter a name, SKU, and category.");
  if (!whole(product.price, 1) || !whole(product.stock, 0) || !whole(product.threshold, 0)) {
    throw new Error("Enter a positive price and valid whole-number stock and threshold.");
  }
  if (state.products.some(p => p.sku.toUpperCase() === product.sku && p.id !== id)) {
    throw new Error("That SKU already exists.");
  }
  const exists = state.products.some(p => p.id === id);
  return { ...state, products: exists ? state.products.map(p => p.id === id ? product : p) : [...state.products, product] };
}

export function restock(state: Workspace, id: string, quantity: number): Workspace {
  if (!whole(quantity, 1)) throw new Error("Enter a positive whole-number quantity.");
  const product = state.products.find(p => p.id === id);
  if (!product) throw new Error("Product not found.");
  if (!whole(product.stock + quantity, 0)) throw new Error("Stock quantity is too large.");
  return { ...state, products: state.products.map(p => p.id === id ? { ...p, stock: p.stock + quantity } : p) };
}

export function recordSale(state: Workspace, productId: string, quantity: number, id: string, date: string): Workspace {
  const product = state.products.find(p => p.id === productId);
  if (!product) throw new Error("Choose a product.");
  if (!whole(quantity, 1)) throw new Error("Enter a positive whole-number quantity.");
  if (quantity > product.stock) throw new Error("There is not enough stock for this sale.");
  if (state.sales.some(s => s.id === id)) throw new Error("Sale already recorded.");
  const sale: Sale = { id, productId, productName: product.name, sku: product.sku, quantity, unitPrice: product.price, date };
  return {
    products: state.products.map(p => p.id === productId ? { ...p, stock: p.stock - quantity } : p),
    sales: [sale, ...state.sales],
  };
}

export const isLow = (p: Product): boolean => p.stock <= p.threshold;
export const revenue = (sales: Sale[]): number => sales.reduce((sum, sale) => sum + sale.quantity * sale.unitPrice, 0);

export function seedWorkspace(now = new Date()): Workspace {
  const products: Product[] = [
    { id: "p1", sku: "SP-001", name: "Everyday Tote", category: "Accessories", price: 45000, stock: 38, threshold: 10 },
    { id: "p2", sku: "SP-002", name: "Canvas Notebook", category: "Stationery", price: 18000, stock: 7, threshold: 10 },
    { id: "p3", sku: "SP-003", name: "Ceramic Mug", category: "Home", price: 32000, stock: 24, threshold: 8 },
    { id: "p4", sku: "SP-004", name: "Desk Organizer", category: "Home", price: 69000, stock: 5, threshold: 6 },
    { id: "p5", sku: "SP-005", name: "Pen Set", category: "Stationery", price: 25000, stock: 46, threshold: 12 },
    { id: "p6", sku: "SP-006", name: "Travel Pouch", category: "Accessories", price: 39000, stock: 18, threshold: 8 },
  ];
  const sales: Sale[] = [];
  for (let day = 29; day >= 0; day--) {
    const count = 2 + ((day * 7 + 3) % 4);
    for (let index = 0; index < count; index++) {
      const p = products[(day * 3 + index * 5 + 1) % products.length];
      sales.push({
        id: `seed-${day}-${index}`, productId: p.id, productName: p.name, sku: p.sku,
        quantity: 1 + ((day + index * 2) % 4), unitPrice: p.price, date: daysAgo(day, now),
      });
    }
  }
  return { products, sales: sales.reverse() };
}
