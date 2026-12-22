import { useState } from "react";
import { daysAgo, isLow, money, revenue, type Product, type Sale, type Workspace } from "./domain";
import { Icon } from "./icons";

export type Page = "overview" | "inventory" | "sales" | "reports";
export type Action = { type: "sale"; productId?: string } | { type: "product"; product?: Product } |
  { type: "restock"; product: Product } | { type: "reset" };

function shortDate(date: string) {
  return new Date(date + "T12:00:00").toLocaleDateString("en-PH", { month: "short", day: "numeric" });
}

export function inPeriod(sales: Sale[], days: number) {
  return sales.filter(s => s.date >= daysAgo(days - 1) && s.date <= daysAgo(0));
}

function RevenueChart({ sales, days }: { sales: Sale[]; days: number }) {
  const points = Array.from({ length: days }, (_, i) => {
    const date = daysAgo(days - 1 - i);
    return { date, value: revenue(sales.filter(s => s.date === date)) };
  });
  const max = Math.max(10000, ...points.map(p => p.value));
  const ceiling = Math.ceil(max / 4) * 4;
  const x = (i: number) => 55 + i * (590 / (points.length - 1));
  const y = (v: number) => 166 - v / ceiling * 140;
  const line = points.map((p, i) => `${i ? "L" : "M"} ${x(i)} ${y(p.value)}`).join(" ");
  const area = `${line} L 645 166 L 55 166 Z`;
  return <div className="chart-wrap">
    <svg className="revenue-chart" viewBox="0 0 670 200" role="img" aria-label={`Daily revenue over the last ${days} days`}>
      <defs><linearGradient id="revenue-fill" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stopColor="#2c9d88" stopOpacity=".25"/><stop offset="100%" stopColor="#2c9d88" stopOpacity=".02"/>
      </linearGradient></defs>
      {Array.from({ length: 5 }, (_, i) => {
        const value = ceiling * i / 4;
        return <g key={i}><line x1="55" x2="645" y1={y(value)} y2={y(value)} stroke="#e4eae8" strokeDasharray="4 4"/>
          <text x="44" y={y(value) + 4} textAnchor="end" className="chart-label">{value === 0 ? "₱0" : `₱${+(value / 100000).toFixed(1)}k`}</text></g>;
      })}
      <path d={area} fill="url(#revenue-fill)"/>
      <path d={line} fill="none" stroke="#258a77" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
      {points.map((p, i) => <g key={p.date}>
        <circle cx={x(i)} cy={y(p.value)} r={days <= 7 ? 4 : 2.5} fill="#fff" stroke="#258a77" strokeWidth="2">
          <title>{shortDate(p.date)} · {money(p.value)}</title>
        </circle>
        {(days <= 7 || i % 5 === 0 || i === days - 1) && <text x={x(i)} y="190" textAnchor="middle" className="chart-label">{shortDate(p.date)}</text>}
      </g>)}
    </svg>
  </div>;
}

export function Overview({ data, act, go }: { data: Workspace; act: (a: Action) => void; go: (p: Page) => void }) {
  const [days, setDays] = useState(7);
  const period = inPeriod(data.sales, days);
  const low = data.products.filter(isLow);
  const units = period.reduce((sum, s) => sum + s.quantity, 0);
  return <>
    <div className="page-heading"><div><p className="eyebrow">STORE PERFORMANCE</p><h1>Inventory overview</h1>
      <p className="subtitle">A live view of your store’s activity and stock levels.</p></div>
      <button className="primary" onClick={() => act({ type: "sale" })}><Icon name="plus"/> Record sale</button>
    </div>
    <div className="metrics">
      {[
        { label: "Total revenue", value: money(revenue(period)), icon: "wallet" as const, note: `Last ${days} days`, color: "mint" },
        { label: "Units sold", value: units.toLocaleString(), icon: "box" as const, note: `${period.length} transactions`, color: "blue" },
        { label: "Low-stock items", value: String(low.length), icon: "alert" as const, note: "Needs attention", color: "amber" },
      ].map(m => <article className="metric card" key={m.label}>
        <div className="metric-top"><span>{m.label}</span><span className={`icon-tile ${m.color}`}><Icon name={m.icon}/></span></div>
        <strong>{m.value}</strong><small>{m.note}</small>
      </article>)}
    </div>
    <div className="overview-grid">
      <section className="card chart-card">
        <div className="section-heading"><div><h2>Revenue trend</h2><p>Sales revenue over time</p></div>
          <select aria-label="Revenue period" value={days} onChange={e => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option>
          </select></div>
        <RevenueChart sales={period} days={days}/>
      </section>
      <section className="card low-card">
        <div className="section-heading"><div><h2>Stock alerts</h2><p>At or below reorder level</p></div></div>
        {low.length ? low.slice(0, 4).map(p => <div className="alert-row" key={p.id}>
          <span className="product-icon"><Icon name="box"/></span>
          <div><b>{p.name}</b><small>{p.stock} left · Reorder at {p.threshold}</small></div>
          <button className="mini" onClick={() => act({ type: "restock", product: p })} aria-label={`Restock ${p.name}`}>Restock</button>
        </div>) : <p className="empty">All stock levels are healthy.</p>}
        <button className="text-button" onClick={() => go("inventory")}>View inventory <span>→</span></button>
      </section>
    </div>
    <section className="card table-card">
      <div className="section-heading"><div><h2>Recent sales</h2><p>Latest transactions</p></div>
        <button className="secondary" onClick={() => go("sales")}>View all</button></div>
      <SalesTable sales={data.sales.slice(0, 5)}/>
    </section>
  </>;
}

export function Inventory({ data, act }: { data: Workspace; act: (a: Action) => void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const products = data.products.filter(p => `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(query.toLowerCase()) &&
    (filter === "all" || isLow(p)));
  return <>
    <div className="page-heading"><div><p className="eyebrow">CATALOG</p><h1>Inventory</h1>
      <p className="subtitle">Manage products and monitor available stock.</p></div>
      <button className="primary" onClick={() => act({ type: "product" })}><Icon name="plus"/> Add product</button></div>
    <section className="card table-card">
      <div className="toolbar"><label className="search"><Icon name="search"/><input placeholder="Search products or SKU" value={query} onChange={e => setQuery(e.target.value)}/></label>
        <select aria-label="Stock filter" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="all">All stock</option><option value="low">Low stock</option></select></div>
      <div className="table-scroll"><table><thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Actions</th></tr></thead>
        <tbody>{products.map(p => <tr key={p.id}><td><b>{p.name}</b><small>{p.sku}</small></td><td>{p.category}</td>
          <td>{money(p.price)}</td><td><span className={`pill ${isLow(p) ? "low" : "good"}`}>{p.stock} units</span></td>
          <td><div className="row-actions"><button className="mini" onClick={() => act({ type: "restock", product: p })}>Restock</button>
            <button className="mini" onClick={() => act({ type: "product", product: p })}>Edit</button>
            <button className="mini" disabled={!p.stock} onClick={() => act({ type: "sale", productId: p.id })}>Sell</button></div></td></tr>)}</tbody></table></div>
      {!products.length && <p className="empty">No matching products.</p>}
    </section>
  </>;
}

export function SalesTable({ sales }: { sales: Sale[] }) {
  return <><div className="table-scroll"><table><thead><tr><th>Product</th><th>Date</th><th>Quantity</th><th>Total</th></tr></thead>
    <tbody>{sales.map(s => <tr key={s.id}><td><b>{s.productName}</b><small>{s.sku}</small></td>
      <td>{shortDate(s.date)}</td><td>{s.quantity}</td><td><b>{money(s.quantity * s.unitPrice)}</b></td></tr>)}</tbody></table></div>
    {!sales.length && <p className="empty">No sales in this period.</p>}</>;
}

export function Sales({ data, act }: { data: Workspace; act: (a: Action) => void }) {
  const [query, setQuery] = useState("");
  const sales = data.sales.filter(s => `${s.productName} ${s.sku}`.toLowerCase().includes(query.toLowerCase()));
  return <>
    <div className="page-heading"><div><p className="eyebrow">TRANSACTIONS</p><h1>Sales</h1>
      <p className="subtitle">Review recorded sales and their totals.</p></div>
      <button className="primary" onClick={() => act({ type: "sale" })}><Icon name="plus"/> Record sale</button></div>
    <section className="card table-card"><div className="toolbar"><label className="search"><Icon name="search"/>
      <input placeholder="Search sales" value={query} onChange={e => setQuery(e.target.value)}/></label></div>
      <SalesTable sales={sales}/></section>
  </>;
}

export function Reports({ data, download }: { data: Workspace; download: (sales: Sale[]) => void }) {
  const [days, setDays] = useState(30);
  const sales = inPeriod(data.sales, days);
  const totals = data.products.map(p => ({ ...p, total: revenue(sales.filter(s => s.productId === p.id)) }))
    .sort((a, b) => b.total - a.total);
  return <>
    <div className="page-heading"><div><p className="eyebrow">ANALYTICS</p><h1>Reports</h1>
      <p className="subtitle">Compare product performance and export transactions.</p></div>
      <button className="primary" onClick={() => download(sales)}><Icon name="download"/> Export CSV</button></div>
    <section className="card chart-card"><div className="section-heading"><div><h2>Revenue trend</h2><p>{money(revenue(sales))} in this period</p></div>
      <select aria-label="Report period" value={days} onChange={e => setDays(Number(e.target.value))}>
        <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option></select></div>
      <RevenueChart sales={sales} days={days}/></section>
    <section className="card table-card"><div className="section-heading"><div><h2>Revenue by product</h2><p>Ranked by sales revenue</p></div></div>
      <div className="table-scroll"><table><thead><tr><th>Product</th><th>Revenue</th><th>Share</th></tr></thead>
        <tbody>{totals.map(p => <tr key={p.id}><td><b>{p.name}</b><small>{p.sku}</small></td><td>{money(p.total)}</td>
          <td><div className="bar"><span style={{ width: `${revenue(sales) ? p.total / revenue(sales) * 100 : 0}%` }}/></div></td></tr>)}</tbody>
      </table></div></section>
  </>;
}
