export type Mode = "cashier" | "barista" | "serve" | "dashboard" | "period" | "settings";
export type TempOption = "Hot" | "Ice";

export interface CatDef {
  id: string;
  name: string;
  hasTemp: boolean;
}

export const DEFAULT_CATEGORIES: CatDef[] = [
  { id: "drink", name: "ドリンク", hasTemp: true },
  { id: "food", name: "フード", hasTemp: false },
  { id: "other", name: "その他", hasTemp: false },
];

export interface MenuItem {
  id: string;
  name: string;
  price: number;
  category: string;
  soldOut: boolean;
  hotPrice?: number;
  icePrice?: number;
  stock?: number;
  // レジ非表示（飲み比べセット専用の豆など）
  hideInRegister?: boolean;
  // セット商品設定（飲み比べセット等）
  isSet?: boolean;
  setCupsPerBean?: number; // 1セットあたりの各豆の消費杯数（例: 0.5, 1, 0）
  setBeanIds?: string[];   // 展開先の対象豆IDリスト
}

export interface RawMenuItem {
  id?: unknown;
  name?: unknown;
  price?: unknown;
  category?: unknown;
  soldOut?: unknown;
  hotPrice?: unknown;
  icePrice?: unknown;
  stock?: unknown;
  hideInRegister?: unknown;
  isSet?: unknown;
  setCupsPerBean?: unknown;
  setBeanIds?: unknown;
}

export interface CartItem {
  id: string;
  name: string;
  price: number;
  category: string;
  quantity: number;
  temperature?: TempOption;
  prepared?: boolean;
  served?: boolean;
}

export interface Order {
  id: string;
  orderNumber: number;
  items: CartItem[];
  totalPrice: number;
  status: "pending" | "completed" | "cancelled";
  date: string;
  store?: string;
  ticketNumber?: string | null;
  handedAtRegister?: boolean;
  createdAt?: { seconds: number; nanoseconds?: number; toMillis?: () => number } | null;
  completedAt?: { seconds: number; nanoseconds?: number; toMillis?: () => number } | null;
  cancelledAt?: { seconds: number; nanoseconds?: number; toMillis?: () => number } | null;
}