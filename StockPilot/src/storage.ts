import { seedWorkspace, type Workspace } from "./domain";

const KEY = "stockpilot-demo-v1";

export function loadWorkspace(): Workspace {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return seedWorkspace();
    const parsed = JSON.parse(raw) as Workspace;
    if (!Array.isArray(parsed.products) || !Array.isArray(parsed.sales)) return seedWorkspace();
    return parsed;
  } catch {
    return seedWorkspace();
  }
}

export function persistWorkspace(workspace: Workspace): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(workspace));
    return true;
  } catch {
    return false;
  }
}

export function exportSales(workspace: Workspace, filename: string) {
  const escape = (value: string | number) => {
    const text = String(value);
    return `"${text.replace(/"/g, '""')}"`;
  };
  const rows = [
    ["Date", "SKU", "Product", "Quantity", "Unit price (PHP)", "Total (PHP)"],
    ...workspace.sales.map(s => [s.date, s.sku, s.productName, s.quantity, (s.unitPrice / 100).toFixed(2), (s.quantity * s.unitPrice / 100).toFixed(2)]),
  ];
  const blob = new Blob([rows.map(row => row.map(escape).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
