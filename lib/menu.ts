import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "./firebase";
import { CatDef, DEFAULT_CATEGORIES, MenuItem, CartItem, SetComponent, EventDef } from "./types";
import { orderEventKey } from "./stores";
import { baseItemId } from "./utils";

export type MenuMutation =
  | { type: "add"; item: MenuItem }
  | {
      type: "editItem";
      id: string;
      name: string;
      category?: string;
      price: number;
      hotPrice?: number;
      icePrice?: number;
      stock?: number;
      hideInRegister?: boolean;
      isSet?: boolean;
      setComponents?: SetComponent[];
    }
  | { type: "delete"; id: string }
  | { type: "toggleSoldOut"; id: string; value: boolean }
  | { type: "moveItem"; id: string; dir: -1 | 1 }
  | { type: "consumeStock"; deltas: { id: string; qty: number }[] }
  | { type: "addCategory"; cat: CatDef }
  | { type: "renameCategory"; id: string; name: string }
  | { type: "toggleCategoryTemp"; id: string; hasTemp: boolean }
  | { type: "deleteCategory"; id: string }
  | { type: "moveCategory"; id: string; dir: -1 | 1 }
  | { type: "toggleTicket"; value: boolean }
  | { type: "toggleAvgTime"; value: boolean };

// セット商品の構成リストを正規化して取得（旧 setBeanIds 形式にも自動対応）
export function getNormalizedSetComponents(item: MenuItem): SetComponent[] {
  if (!item.isSet) return [];
  if (Array.isArray(item.setComponents) && item.setComponents.length > 0) {
    return item.setComponents
      .filter((c) => c && c.itemId)
      .map((c) => ({
        itemId: String(c.itemId),
        quantity: Number.isFinite(Number(c.quantity)) && Number(c.quantity) >= 0 ? Number(c.quantity) : 0,
      }));
  }
  if (Array.isArray(item.setBeanIds) && item.setBeanIds.length > 0) {
    const q = Number.isFinite(Number(item.setCupsPerBean)) ? Number(item.setCupsPerBean) : 1;
    return item.setBeanIds.map((id) => ({ itemId: String(id), quantity: q }));
  }
  return [];
}

// 注文された商品リストから、実在庫を消費するベース商品IDごとの数量を集計（全カテゴリセット対応）
export function expandStockConsumption(
  orderItems: CartItem[],
  menuItems: MenuItem[]
): Record<string, number> {
  const consumption: Record<string, number> = {};
  const menuMap = new Map<string, MenuItem>();
  for (const m of menuItems) menuMap.set(m.id, m);

  for (const ci of orderItems) {
    const base = baseItemId(ci.id);
    const qty = ci.quantity || 0;
    if (qty <= 0) continue;

    const menu = menuMap.get(base);
    if (menu && menu.isSet) {
      const comps = getNormalizedSetComponents(menu);
      if (comps.length > 0) {
        for (const comp of comps) {
          if (comp.quantity > 0) {
            consumption[comp.itemId] = (consumption[comp.itemId] || 0) + comp.quantity * qty;
          }
        }
      }
      // セット商品自体にも個別在庫が設定されている場合はあわせて消費
      if (menu.stock != null) {
        consumption[base] = (consumption[base] || 0) + qty;
      }
    } else {
      consumption[base] = (consumption[base] || 0) + qty;
    }
  }
  return consumption;
}

export function sanitizeMenuItem(item: MenuItem): Record<string, unknown> {
  const clean: Record<string, unknown> = {
    id: item.id,
    name: item.name,
    price: item.price,
    category: item.category,
    soldOut: Boolean(item.soldOut),
  };
  if (item.hotPrice != null) clean.hotPrice = item.hotPrice;
  if (item.icePrice != null) clean.icePrice = item.icePrice;
  if (item.stock != null) clean.stock = item.stock;
  if (item.hideInRegister) clean.hideInRegister = true;
  if (item.isSet) {
    clean.isSet = true;
    const comps = Array.isArray(item.setComponents)
      ? item.setComponents.map((c) => ({
          itemId: String(c.itemId),
          quantity: Number.isFinite(c.quantity) && c.quantity >= 0 ? c.quantity : 0,
        }))
      : Array.isArray(item.setBeanIds)
      ? item.setBeanIds.map((id) => ({
          itemId: String(id),
          quantity: Number.isFinite(Number(item.setCupsPerBean)) ? Number(item.setCupsPerBean) : 0,
        }))
      : [];
    clean.setComponents = comps;
  }
  return clean;
}

// 新規出店を作成し、必要に応じて既存の出店からメニュー・カテゴリ設定をコピーする
export async function createEventWithMenu(params: {
  title: string;
  subtitle?: string;
  folderId?: string | null;
  copyFromMenuKey?: string;
}): Promise<EventDef> {
  const newEvent: EventDef = {
    id: `evt_${Date.now()}`,
    title: params.title.trim(),
    ...(params.subtitle?.trim() ? { subtitle: params.subtitle.trim() } : {}),
    folderId: params.folderId ?? null,
    createdAt: Date.now(),
  };

  const eventsRef = doc(db, "config", "events");
  const newMenuRef = doc(db, "menus", newEvent.id);
  const srcMenuRef = params.copyFromMenuKey ? doc(db, "menus", params.copyFromMenuKey) : null;

  await runTransaction(db, async (tx) => {
    const eventsSnap = await tx.get(eventsRef);
    const srcSnap = srcMenuRef ? await tx.get(srcMenuRef) : null;

    const existing: EventDef[] =
      eventsSnap.exists() && Array.isArray(eventsSnap.data().events)
        ? [...(eventsSnap.data().events as EventDef[])]
        : [];
    existing.unshift(newEvent);

    tx.set(eventsRef, { events: existing }, { merge: true });

    if (srcSnap && srcSnap.exists()) {
      const srcData = srcSnap.data();
      const copiedItems = Array.isArray(srcData.items)
        ? (srcData.items as MenuItem[]).map((it) =>
            sanitizeMenuItem({
              ...it,
              soldOut: false, // 新規出店では売り切れ状態をリセット
            })
          )
        : [];
      const copiedCats =
        Array.isArray(srcData.categories) && srcData.categories.length > 0
          ? srcData.categories
          : DEFAULT_CATEGORIES;

      tx.set(newMenuRef, {
        items: copiedItems,
        categories: copiedCats,
        useTicket: Boolean(srcData.useTicket),
        showAvgTime: Boolean(srcData.showAvgTime),
      });
    } else {
      tx.set(newMenuRef, {
        items: [],
        categories: DEFAULT_CATEGORIES,
        useTicket: false,
        showAvgTime: false,
      });
    }
  });

  return newEvent;
}

export async function mutateMenu(menuKey: string, action: MenuMutation): Promise<void> {
  const ref = doc(db, "menus", menuKey);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists() ? snap.data() : {};
    const items: MenuItem[] = Array.isArray(data.items) ? [...data.items] : [];
    const categories: CatDef[] =
      Array.isArray(data.categories) && data.categories.length > 0
        ? [...data.categories]
        : [...DEFAULT_CATEGORIES];
    let useTicket = Boolean(data.useTicket);
    let showAvgTime = Boolean(data.showAvgTime);

    switch (action.type) {
      case "add": {
        items.push(sanitizeMenuItem(action.item) as unknown as MenuItem);
        break;
      }
      case "editItem": {
        const idx = items.findIndex((i) => i.id === action.id);
        if (idx > -1) {
          const updated: MenuItem = {
            ...items[idx],
            name: action.name,
            category: action.category ?? items[idx].category,
            price: action.price,
            hotPrice: action.hotPrice,
            icePrice: action.icePrice,
            stock: action.stock,
            hideInRegister: action.hideInRegister ?? items[idx].hideInRegister,
            isSet: action.isSet,
            setComponents: action.setComponents,
            setBeanIds: undefined,
            setCupsPerBean: undefined,
          };
          items[idx] = sanitizeMenuItem(updated) as unknown as MenuItem;
        }
        break;
      }
      case "delete": {
        const idx = items.findIndex((i) => i.id === action.id);
        if (idx > -1) items.splice(idx, 1);
        break;
      }
      case "toggleSoldOut": {
        const idx = items.findIndex((i) => i.id === action.id);
        if (idx > -1) items[idx] = { ...items[idx], soldOut: action.value };
        break;
      }
      case "moveItem": {
        const idx = items.findIndex((i) => i.id === action.id);
        const target = idx + action.dir;
        if (idx > -1 && target >= 0 && target < items.length) {
          const [moved] = items.splice(idx, 1);
          items.splice(target, 0, moved);
        }
        break;
      }
      case "consumeStock": {
        for (const d of action.deltas) {
          const idx = items.findIndex((i) => i.id === d.id);
          if (idx > -1 && items[idx].stock != null) {
            const nextStock = Math.max(0, (items[idx].stock ?? 0) - d.qty);
            items[idx] = { ...items[idx], stock: Math.round(nextStock * 1000) / 1000 };
          }
        }
        break;
      }
      case "addCategory": {
        categories.push(action.cat);
        break;
      }
      case "renameCategory": {
        const idx = categories.findIndex((c) => c.id === action.id);
        if (idx > -1) {
          const oldName = categories[idx].name;
          categories[idx] = { ...categories[idx], name: action.name };
          for (let i = 0; i < items.length; i++) {
            if (items[i].category === oldName) {
              items[i] = { ...items[i], category: action.name };
            }
          }
        }
        break;
      }
      case "toggleCategoryTemp": {
        const idx = categories.findIndex((c) => c.id === action.id);
        if (idx > -1) {
          categories[idx] = { ...categories[idx], hasTemp: action.hasTemp };
        }
        break;
      }
      case "deleteCategory": {
        if (categories.length <= 1) break;
        const idx = categories.findIndex((c) => c.id === action.id);
        if (idx > -1) {
          const removedName = categories[idx].name;
          categories.splice(idx, 1);
          const fallbackName = categories[0].name;
          for (let i = 0; i < items.length; i++) {
            if (items[i].category === removedName) {
              items[i] = { ...items[i], category: fallbackName };
            }
          }
        }
        break;
      }
      case "moveCategory": {
        const idx = categories.findIndex((c) => c.id === action.id);
        const target = idx + action.dir;
        if (idx > -1 && target >= 0 && target < categories.length) {
          const [moved] = categories.splice(idx, 1);
          categories.splice(target, 0, moved);
        }
        break;
      }
      case "toggleTicket": {
        useTicket = action.value;
        break;
      }
      case "toggleAvgTime": {
        showAvgTime = action.value;
        break;
      }
    }

    tx.set(
      ref,
      {
        items: items.map((it) => sanitizeMenuItem(it)),
        categories,
        useTicket,
        showAvgTime,
      },
      { merge: true }
    );
  });
}

export async function cancelOrderWithRestock(orderId: string): Promise<number> {
  const orderRef = doc(db, "orders", orderId);

  return await runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error("注文が見つかりません");
    const orderData = orderSnap.data();
    if (orderData.status === "cancelled") return 0;

    const mKey = orderEventKey(orderData as { eventId?: string; date?: string; store?: string });
    const menuRef = doc(db, "menus", mKey);
    const menuSnap = mKey ? await tx.get(menuRef) : null;

    let restockedQty = 0;
    const orderItems = Array.isArray(orderData.items) ? (orderData.items as CartItem[]) : [];

    if (menuSnap && menuSnap.exists() && mKey) {
      const mData = menuSnap.data();
      const menuItems: MenuItem[] = Array.isArray(mData.items) ? [...mData.items] : [];
      let menuChanged = false;

      const qtyByBase = expandStockConsumption(orderItems, menuItems);

      for (const [baseId, qty] of Object.entries(qtyByBase)) {
        const idx = menuItems.findIndex((m) => m.id === baseId);
        if (idx > -1 && menuItems[idx].stock != null && qty > 0) {
          const nextStock = Math.round(((menuItems[idx].stock ?? 0) + qty) * 1000) / 1000;
          menuItems[idx] = { ...menuItems[idx], stock: nextStock };
          restockedQty += qty;
          menuChanged = true;
        }
      }

      if (menuChanged) {
        tx.set(menuRef, { items: menuItems.map((it) => sanitizeMenuItem(it)) }, { merge: true });
      }
    }

    tx.update(orderRef, {
      status: "cancelled",
      cancelledAt: serverTimestamp(),
    });

    return restockedQty;
  });
}

export async function updateOrderWithStockAdjust(
  orderId: string,
  newItems: CartItem[],
  newTotal: number
): Promise<number> {
  const orderRef = doc(db, "orders", orderId);

  return await runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) throw new Error("注文が見つかりません");
    const orderData = orderSnap.data();
    if (orderData.status === "cancelled") {
      throw new Error("取消済みの注文は編集できません");
    }

    const oldItems = Array.isArray(orderData.items) ? (orderData.items as CartItem[]) : [];

    let adjustedKinds = 0;
    const mKey = orderEventKey(orderData as { eventId?: string; date?: string; store?: string });

    if (mKey) {
      const menuRef = doc(db, "menus", mKey);
      const menuSnap = await tx.get(menuRef);

      if (menuSnap.exists()) {
        const mData = menuSnap.data();
        const menuItems: MenuItem[] = Array.isArray(mData.items) ? [...mData.items] : [];

        const oldByBase = expandStockConsumption(oldItems, menuItems);
        const newByBase = expandStockConsumption(newItems, menuItems);

        const allBaseIds = new Set([...Object.keys(oldByBase), ...Object.keys(newByBase)]);
        const deltas: Record<string, number> = {};
        allBaseIds.forEach((baseId) => {
          const diff = (newByBase[baseId] || 0) - (oldByBase[baseId] || 0);
          if (Math.abs(diff) > 1e-6) deltas[baseId] = diff;
        });

        let menuChanged = false;

        for (const [baseId, diff] of Object.entries(deltas)) {
          const idx = menuItems.findIndex((m) => m.id === baseId);
          if (idx > -1 && menuItems[idx].stock != null) {
            const nextStock = Math.max(0, Math.round(((menuItems[idx].stock ?? 0) - diff) * 1000) / 1000);
            menuItems[idx] = { ...menuItems[idx], stock: nextStock };
            adjustedKinds += 1;
            menuChanged = true;
          }
        }

        if (menuChanged) {
          tx.set(menuRef, { items: menuItems.map((it) => sanitizeMenuItem(it)) }, { merge: true });
        }
      }
    }

    tx.update(orderRef, {
      items: newItems,
      totalPrice: newTotal,
    });

    return adjustedKinds;
  });
}