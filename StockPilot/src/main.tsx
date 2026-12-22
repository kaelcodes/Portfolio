import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { dayKey, money, parsePrice, type Product, type Workspace } from "./domain";
import { applyCommand, type Command } from "./commands";
import { Icon, type IconName } from "./icons";
import { exportSales, loadWorkspace, persistWorkspace } from "./storage";
import { Inventory, Overview, Reports, Sales, type Action, type Page } from "./views";
import "./styles.css";

const navigation: { page: Page; label: string; icon: IconName }[] = [
  { page: "overview", label: "Overview", icon: "grid" },
  { page: "inventory", label: "Inventory", icon: "box" },
  { page: "sales", label: "Sales", icon: "receipt" },
  { page: "reports", label: "Reports", icon: "chart" },
];
const id = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const serverMode = document.querySelector('meta[name="stockpilot-storage"]')?.getAttribute("content") === "server";

async function serverRequest(command?: Command): Promise<Workspace> {
  const response = await fetch(command ? "/api/commands" : "/api/workspace", command ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
  } : undefined);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Could not reach the workspace.");
  return body as Workspace;
}

function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="modal" onCancel={e => { e.preventDefault(); close(); }}>
    <div className="modal-heading"><h2>{title}</h2><button className="icon-button" aria-label="Close" onClick={close}><Icon name="close"/></button></div>
    {children}
  </dialog>;
}

function ActionForm({ action, data, close, commit }: {
  action: Exclude<Action, { type: "reset" }>; data: Workspace; close: () => void;
  commit: (command: Command, message: string) => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState(action.type === "sale" ? action.productId ?? data.products.find(p => p.stock > 0)?.id ?? "" : "");
  const [quantity, setQuantity] = useState("1");
  const product = data.products.find(p => p.id === selected);
  const editing = action.type === "product" ? action.product : undefined;
  const title = action.type === "sale" ? "Record sale" : action.type === "restock" ? "Restock product" : editing ? "Edit product" : "Add product";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (key: string) => String(form.get(key) ?? "");
    setSaving(true);
    try {
      if (action.type === "sale") {
        await commit({ type: "sale", productId: selected, quantity: Number(quantity), id: id(), date: dayKey(new Date()) }, "Sale recorded and stock updated.");
      } else if (action.type === "restock") {
        await commit({ type: "restock", productId: action.product.id, quantity: Number(quantity) }, "Stock updated.");
      } else {
        const input: Omit<Product, "id"> = {
          name: get("name"), sku: get("sku"), category: get("category"), price: parsePrice(get("price")),
          stock: Number(get("stock")), threshold: Number(get("threshold")),
        };
        await commit({ type: "product", input, id: editing?.id ?? id() }, editing ? "Product updated." : "Product added.");
      }
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  }
  return <Modal title={title} close={close}><form onSubmit={submit} className="modal-form">
    {action.type === "sale" && <>
      <label>Product<select value={selected} onChange={e => setSelected(e.target.value)} required>
        <option value="" disabled>Choose a product</option>
        {data.products.map(p => <option key={p.id} value={p.id} disabled={!p.stock}>{p.name} · {p.stock} available</option>)}
      </select></label>
      <label>Quantity<input type="number" min="1" max={product?.stock || 1} step="1" required value={quantity} onChange={e => setQuantity(e.target.value)}/></label>
      {product && <div className="form-summary"><span>Sale total</span><strong>{money(product.price * (Number(quantity) || 0))}</strong></div>}
    </>}
    {action.type === "restock" && <>
      <p className="form-note">{action.product.name} · {action.product.stock} units currently available</p>
      <label>Units to add<input type="number" min="1" max="1000000" step="1" required value={quantity} onChange={e => setQuantity(e.target.value)}/></label>
    </>}
    {action.type === "product" && <>
      <label>Product name<input name="name" required maxLength={80} defaultValue={editing?.name}/></label>
      <div className="form-grid"><label>SKU<input name="sku" required maxLength={32} defaultValue={editing?.sku}/></label>
        <label>Category<input name="category" required maxLength={40} defaultValue={editing?.category}/></label></div>
      <div className="form-grid"><label>Price (PHP)<input name="price" inputMode="decimal" required placeholder="0.00" defaultValue={editing ? (editing.price / 100).toFixed(2) : ""}/></label>
        <label>Stock<input name="stock" type="number" min="0" max="1000000" step="1" required defaultValue={editing?.stock ?? 0}/></label></div>
      <label>Reorder threshold<input name="threshold" type="number" min="0" max="1000000" step="1" required defaultValue={editing?.threshold ?? 10}/></label>
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="modal-actions"><button type="button" className="secondary" onClick={close}>Cancel</button>
      <button className="primary" type="submit" disabled={saving}>{action.type === "sale" ? "Record sale" : action.type === "restock" ? "Add stock" : "Save product"}</button></div>
  </form></Modal>;
}

function App() {
  const [data, setData] = useState(loadWorkspace);
  const [ready, setReady] = useState(!serverMode);
  const [page, setPage] = useState<Page>("overview");
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!serverMode && !persistWorkspace(data)) setNotice("Browser storage is unavailable. Changes will last until you close this page.");
  }, [data]);
  useEffect(() => {
    if (!serverMode) return;
    serverRequest().then(setData).catch(() => setNotice("Could not load the server workspace.")).finally(() => setReady(true));
  }, []);
  async function commit(command: Command, message: string) {
    const next = serverMode ? await serverRequest(command) : applyCommand(data, command);
    setData(next);
    setNotice(message);
  }
  async function resetDemo() {
    try {
      await commit({ type: "reset" }, "Demo reset.");
      setAction(null);
      setPage("overview");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not reset the demo.");
      setAction(null);
    }
  }
  function go(next: Page) { setPage(next); setNotice(""); }
  const current = navigation.find(n => n.page === page)!;
  if (!ready) return <p className="empty">Loading workspace…</p>;
  return <div className="app">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><Icon name="chart"/></span><div><b>StockPilot</b><small>Inventory workspace</small></div></div>
      <div className="nav-label">WORKSPACE</div>
      <nav aria-label="Workspace">{navigation.map(n => <button key={n.page} className={page === n.page ? "nav-active" : ""}
        aria-current={page === n.page ? "page" : undefined} onClick={() => go(n.page)}><Icon name={n.icon}/><span>{n.label}</span></button>)}</nav>
      <div className="sidebar-bottom"><span className="demo-dot"/> {serverMode ? "SQL workspace" : "Demo workspace"}</div>
    </aside>
    <div className="workspace">
      <header className="topbar"><div className="breadcrumb"><span>Workspace</span><span className="slash">/</span><b>{current.label}</b></div>
        <button className="reset" onClick={() => setAction({ type: "reset" })}><Icon name="refresh"/> Reset demo</button></header>
      <main className="content">
        {notice && <div className="notice" role="status">{notice}<button aria-label="Dismiss message" onClick={() => setNotice("")}><Icon name="close"/></button></div>}
        {page === "overview" && <Overview data={data} act={setAction} go={go}/>}
        {page === "inventory" && <Inventory data={data} act={setAction}/>}
        {page === "sales" && <Sales data={data} act={setAction}/>}
        {page === "reports" && <Reports data={data} download={sales => {
          exportSales({ ...data, sales }, "stockpilot-sales.csv"); setNotice("Sales report exported.");
        }}/>}
      </main>
    </div>
    {action && action.type !== "reset" && <ActionForm key={action.type} action={action} data={data} close={() => setAction(null)} commit={commit}/>}
    {action?.type === "reset" && <Modal title="Reset demo?" close={() => setAction(null)}>
      <p className="form-note">This replaces your demo products and sales with the original sample data.</p>
      <div className="modal-actions"><button className="secondary" onClick={() => setAction(null)}>Cancel</button>
        <button className="primary" onClick={resetDemo}>Reset demo</button></div>
    </Modal>}
  </div>;
}

createRoot(document.getElementById("root")!).render(<App/>);
