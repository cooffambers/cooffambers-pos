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

export interface AlertSettings {
  baristaPresets: number[]; // 例: [10, 15, 20]
  baristaDefaultMin: number; // 例: 10
  periodOverMin: number; // 例: 10
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  baristaPresets: [10, 15, 20],
  baristaDefaultMin: 10,
  periodOverMin: 10,
};

export interface SetComponent {
  itemId: string;
  quantity: number; // 1セットあたりの消費数（例: 0.5, 1, 0）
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
  store?: string;
  ticketNumber?: string | null;
  handedAtRegister?: boolean;
  createdAt?: { seconds: number; nanoseconds?: number; toMillis?: () => number } | null;
  completedAt?: { seconds: number; nanoseconds?: number; toMillis?: () => number } | null;
  cancelledAt?: { seconds: number; nanoseconds?: number; toMillis?: () => number } | null;
}