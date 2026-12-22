import { recordSale, restock, saveProduct, seedWorkspace, type ProductInput, type Workspace } from "./domain.ts";

export type Command =
  | { type: "product"; input: ProductInput; id: string }
  | { type: "restock"; productId: string; quantity: number }
  | { type: "sale"; productId: string; quantity: number; id: string; date: string }
  | { type: "reset" };

export function applyCommand(state: Workspace, command: Command): Workspace {
  switch (command.type) {
    case "product": return saveProduct(state, command.input, command.id);
    case "restock": return restock(state, command.productId, command.quantity);
    case "sale": return recordSale(state, command.productId, command.quantity, command.id, command.date);
    case "reset": return seedWorkspace();
    default: throw new Error("Unknown operation.");
  }
}
