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

export interface SetComponent {
  itemId: string;
  quantity: number; // 1セットあたりの消費数（例: 0.5, 1, 0）
}

export interface EventFolder {
  id: string;
  name: string;
  parentId?: string | null; // null / undefined の場合はルート直下
  createdAt?: number;
}

export interface EventDef {
  id: string;
  title: string;
  subtitle?: string; // 開催日程メモ・場所など（例: 11/1〜11/3 模擬店）
  folderId?: string | null; // 所属フォルダID（null / undefined はルート直下）
  createdAt?: number;
  isLegacy?: boolean; // 旧日付ベースデータの互換表示用
}

export interface MenuItem {
  id: string;
  name: string;
  price: number;
  category: string;
  soldOut: boolean;
  hotPrice?: number;
  icePrice?: number;
  stock?: number;
  // レジ非表示（セット専用アイテム：飲み比べ用豆・ミニお菓子等）
  hideInRegister?: boolean;
  // セット商品設定
  isSet?: boolean;
  setComponents?: SetComponent[];
  // 旧形式との互換用
  setCupsPerBean?: number;
  setBeanIds?: string[];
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
  setComponents?: unknown;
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
  eventId?: string;
  store?: string;
  ticketNumber?: string | null;
  handedAtRegister?: boolean;
  createdAt?: { seconds: number; nanoseconds?: number; toMillis?: () => number } | null;
  completedAt?: { seconds: number; nanoseconds?: number; toMillis?: () => number } | null;
  cancelledAt?: { seconds: number; nanoseconds?: number; toMillis?: () => number } | null;
}