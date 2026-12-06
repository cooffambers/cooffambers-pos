import { doc, runTransaction } from "firebase/firestore";
import { db } from "./firebase";
import { EventDef } from "./types";

export interface StoreDef {
  id: string;
  name: string;
}

export const MAIN_STORE_ID = "main";
export const DEFAULT_STORES: StoreDef[] = [{ id: MAIN_STORE_ID, name: "メイン" }];

export function menuDocId(date: string, storeId: string): string {
  return !storeId || storeId === MAIN_STORE_ID ? date : `${date}_${storeId}`;
}

export function orderStoreId(order: { store?: string }): string {
  return order.store || MAIN_STORE_ID;
}

// 注文がどの出店プロジェクト（または旧日付キー）に属するかを判定
export function orderEventKey(order: { eventId?: string; date?: string; store?: string }): string {
  if (order.eventId) return order.eventId;
  return menuDocId(String(order.date || ""), orderStoreId(order));
}

export type StoreMutation =
  | { type: "add"; name: string }
  | { type: "rename"; id: string; name: string }
  | { type: "delete"; id: string };

export async function mutateStores(action: StoreMutation): Promise<void> {
  const ref = doc(db, "config", "stores");
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const raw = snap.exists() ? (snap.data().stores as StoreDef[] | undefined) : undefined;
    const stores: StoreDef[] = Array.isArray(raw) && raw.length ? [...raw] : [...DEFAULT_STORES];

    switch (action.type) {
      case "add":
        stores.push({ id: `store_${Date.now()}`, name: action.name });
        break;
      case "rename": {
        const idx = stores.findIndex((s) => s.id === action.id);
        if (idx > -1) stores[idx] = { ...stores[idx], name: action.name };
        break;
      }
      case "delete": {
        if (action.id === MAIN_STORE_ID || stores.length <= 1) break;
        const idx = stores.findIndex((s) => s.id === action.id);
        if (idx > -1) stores.splice(idx, 1);
        break;
      }
    }

    tx.set(ref, { stores }, { merge: true });
  });
}

// 出店プロジェクトの編集・削除
export type EventMutation =
  | { type: "rename"; id: string; title: string; subtitle?: string }
  | { type: "delete"; id: string };

export async function mutateEvents(action: EventMutation): Promise<void> {
  const ref = doc(db, "config", "events");
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const raw = snap.exists() ? (snap.data().events as EventDef[] | undefined) : undefined;
    const events: EventDef[] = Array.isArray(raw) ? [...raw] : [];

    switch (action.type) {
      case "rename": {
        const idx = events.findIndex((e) => e.id === action.id);
        if (idx > -1) {
          events[idx] = {
            ...events[idx],
            title: action.title,
            ...(action.subtitle ? { subtitle: action.subtitle } : { subtitle: "" }),
          };
        }
        break;
      }
      case "delete": {
        const idx = events.findIndex((e) => e.id === action.id);
        if (idx > -1) events.splice(idx, 1);
        break;
      }
    }

    tx.set(ref, { events }, { merge: true });
  });
}