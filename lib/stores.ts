import { doc, runTransaction } from "firebase/firestore";
import { db } from "./firebase";
import { EventDef, EventFolder } from "./types";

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

// 出店プロジェクトの編集・削除・フォルダ移動
export type EventMutation =
  | { type: "rename"; id: string; title: string; subtitle?: string }
  | { type: "delete"; id: string }
  | { type: "moveToFolder"; id: string; folderId: string | null; legacyTitle?: string };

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
      case "moveToFolder": {
        const idx = events.findIndex((e) => e.id === action.id);
        if (idx > -1) {
          events[idx] = {
            ...events[idx],
            folderId: action.folderId ?? null,
          };
        } else if (action.legacyTitle) {
          // 旧日付アーカイブをフォルダ移動した場合は EventDef として登録して所属先を保持する
          events.push({
            id: action.id,
            title: action.legacyTitle,
            subtitle: "旧日付データ",
            folderId: action.folderId ?? null,
            isLegacy: true,
          });
        }
        break;
      }
    }

    tx.set(ref, { events }, { merge: true });
  });
}

// 多階層フォルダの作成・リネーム・削除・移動
export type FolderMutation =
  | { type: "add"; name: string; parentId?: string | null }
  | { type: "rename"; id: string; name: string }
  | { type: "delete"; id: string }
  | { type: "move"; id: string; parentId: string | null };

function collectDescendantFolderIds(rootId: string, folders: EventFolder[]): Set<string> {
  const result = new Set<string>([rootId]);
  let added = true;
  while (added) {
    added = false;
    for (const f of folders) {
      if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
        result.add(f.id);
        added = true;
      }
    }
  }
  return result;
}

export async function mutateFolders(action: FolderMutation): Promise<void> {
  const ref = doc(db, "config", "events");
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists() ? snap.data() : {};
    const folders: EventFolder[] = Array.isArray(data.folders) ? [...(data.folders as EventFolder[])] : [];
    const events: EventDef[] = Array.isArray(data.events) ? [...(data.events as EventDef[])] : [];

    switch (action.type) {
      case "add": {
        const trimmed = action.name.trim();
        if (!trimmed) break;
        folders.push({
          id: `fld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: trimmed,
          parentId: action.parentId ?? null,
          createdAt: Date.now(),
        });
        break;
      }
      case "rename": {
        const idx = folders.findIndex((f) => f.id === action.id);
        const trimmed = action.name.trim();
        if (idx > -1 && trimmed) {
          folders[idx] = { ...folders[idx], name: trimmed };
        }
        break;
      }
      case "delete": {
        const target = folders.find((f) => f.id === action.id);
        if (!target) break;
        const fallbackParent = target.parentId ?? null;
        // 削除対象フォルダのみを消し、直下の子フォルダと出店データは1つ上の階層へ逃がす
        const nextFolders = folders
          .filter((f) => f.id !== action.id)
          .map((f) => (f.parentId === action.id ? { ...f, parentId: fallbackParent } : f));
        const nextEvents = events.map((ev) =>
          ev.folderId === action.id ? { ...ev, folderId: fallbackParent } : ev
        );
        tx.set(ref, { folders: nextFolders, events: nextEvents }, { merge: true });
        return;
      }
      case "move": {
        if (action.id === action.parentId) break;
        const descendants = collectDescendantFolderIds(action.id, folders);
        if (action.parentId && descendants.has(action.parentId)) break; // 自分の配下には移動不可
        const idx = folders.findIndex((f) => f.id === action.id);
        if (idx > -1) {
          folders[idx] = { ...folders[idx], parentId: action.parentId ?? null };
        }
        break;
      }
    }

    tx.set(ref, { folders, events }, { merge: true });
  });
}