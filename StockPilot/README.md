# StockPilot

An interactive inventory and sales dashboard built with React, TypeScript, Vite, and an optional Node.js/SQLite server. It runs as a standalone app or inside a portfolio iframe.

## Run locally

Install Node.js 24 or newer, then run

```sh
npm install
npm run dev
```

Open the address printed by Vite. Run `npm test` for the inventory logic tests and `npm run build` for a production build in `dist/`.

## Run with the SQL server

```sh
npm run build
npm run serve
```

Open http://127.0.0.1:4318. The server serves the built interface and a JSON API. It stores products and sales in `data/stockpilot.sqlite` and records each sale with its stock update in one SQL transaction. The database is seeded on first start. Set `PORT` to use another local port.

The API exposes `GET /api/workspace` and `POST /api/commands`. Commands support product creation and editing, restocking, recording sales, and resetting sample data.

## Demo workflow

1. Record a sale from Overview or Sales. Revenue and available stock update immediately.
2. Open Inventory to search, filter low stock, add or edit products, and restock.
3. Open Reports to switch periods and export the filtered sales as CSV.
4. Use Reset demo to restore the fictional sample data.

The static demo stores changes in the browser’s local storage. Each browser keeps its own copy. The optional server mode stores changes in SQLite. Prices are stored as integer centavos and displayed in Philippine pesos.

## Portfolio deployment

Run `npm run build` and copy the contents of `dist/` to a directory served by GitHub Pages. The build uses relative asset paths so it can be hosted below the portfolio root. Embed that directory’s `index.html` in the project showcase.
