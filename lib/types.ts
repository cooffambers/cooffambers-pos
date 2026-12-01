import { Timestamp } from "firebase/firestore";

export type Mode = "cashier" | "barista" | "serve" | "dashboard" | "period" | "settings";

export interface CatDef {
  id: string;
  name: string;
  hasTemp: boolean;
}

export const DEFAULT_CATEGORIES: CatDef[] = [
  { id: "drink", name: "ドリンク", hasTemp: false },
  { id: "food", name: "フード", hasTemp: false },
  { id: "other", name: "その他", hasTemp: false },
];

export type TempOption = "Hot" | "Ice";

export interface MenuItem {
  id: string;
  name: string;
  price: number;
  category: string;
  soldOut: boolean;
  hotPrice?: number;
  icePrice?: number;
  stock?: number;
}

export interface RawMenuItem {
  id: string | number;
  name: string;
  price: string | number;
  category: string;
  soldOut?: boolean;
  hotPrice?: string | number;
  icePrice?: string | number;
  stock?: string | number;
}

export interface CartItem {
  id: string;
  name: string;
  price: number;
  temperature?: "Hot" | "Ice";
  quantity: number;
  category: string;
  prepared?: boolean; // バリスタ側の「作り完了」チェック
  served?: boolean;   // 提供側の「お渡し完了」チェック
}

export interface Order {
  id: string;
  orderNumber: number;
  items: CartItem[];
  totalPrice: number;
  status: "pending" | "completed" | "cancelled";
  date: string;
  store?: string;
  createdAt: Timestamp | null;
  completedAt?: Timestamp | null;
  ticketNumber?: string | null;
  handedAtRegister?: boolean;
}