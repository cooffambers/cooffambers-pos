"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { collection, query, orderBy, onSnapshot, doc } from "firebase/firestore";
import { db, ensureSignedIn } from "../lib/firebase";
import { Mode, MenuItem, RawMenuItem, Order, CatDef, DEFAULT_CATEGORIES, SetComponent, EventDef } from "../lib/types";
import { parseToNumber } from "../lib/utils";
import { ToastProvider, useToast } from "../lib/toast";
import { playOrderChime } from "../lib/sound";
import { MAIN_STORE_ID, orderEventKey } from "../lib/stores";
import CashierView from "./cashier-view";
import BaristaView from "./barista-view";
import ServeView from "./serve-view";
import SettingsView from "./settings-view";
import EventHomeView from "./event-home-view";

const Loading = () => <div className="text-center py-24 text-zinc-400 text-sm tracking-wide">読み込み中…</div>;
const DashboardView = dynamic(() => import("./dashboard-view"), { loading: Loading, ssr: false });
const PeriodView = dynamic(() => import("./period-view"), { loading: Loading, ssr: false });

function resolveBasePrice(item: { price: number; hotPrice?: number; icePrice?: number }): number {
  if (item.price > 0) return item.price;
  if (item.hotPrice != null && item.hotPrice > 0) return item.hotPrice;
  if (item.icePrice != null && item.icePrice > 0) return item.icePrice;
  return item.price;
}

function parseSetComponents(item: RawMenuItem): SetComponent[] {
  if (Array.isArray(item.setComponents)) {
    return item.setComponents
      .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
      .map((c) => ({
        itemId: String(c.itemId ?? ""),
        quantity: Number.isFinite(Number(c.quantity)) ? Number(c.quantity) : 0,
      }))
      .filter((c) => c.itemId !== "");
  }
  if (Array.isArray(item.setBeanIds)) {
    const qty = Number.isFinite(Number(item.setCupsPerBean)) ? Number(item.setCupsPerBean) : 0;
    return item.setBeanIds.map((id) => ({ itemId: String(id), quantity: qty }));
  }
  return [];
}

function OrderNotifier({ orders, isOrdersLoading, active, soundOn }: { orders: Order[]; isOrdersLoading: boolean; active: boolean; soundOn: boolean }) {
  const { showToast } = useToast();
  const seenIds = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (isOrdersLoading) {
      seenIds.current = null;
      return;
    }
    if (seenIds.current === null) {
      seenIds.current = new Set(orders.map((o) => o.id));
      return;
    }
    const fresh = orders.filter((o) => !seenIds.current!.has(o.id));
    fresh.forEach((o) => seenIds.current!.add(o.id));
    const newPending = fresh.filter((o) => o.status === "pending");
    if (newPending.length === 0 || !active) return;
    const itemCount = newPending.reduce((sum, o) => sum + (o.items?.reduce((s, i) => s + i.quantity, 0) ?? 0), 0);
    const label =
      newPending.length === 1
        ? `新着オーダー${newPending[0].ticketNumber ? `（No. ${newPending[0].ticketNumber}）` : ""} — ${itemCount}品`
        : `新着オーダー ${newPending.length}件 — 計${itemCount}品`;
    showToast(label, "info");
    if (soundOn) playOrderChime();
  }, [orders, isOrdersLoading, active, soundOn, showToast]);

  return null;
}

const NAV_ITEMS: { mode: Mode; label: string; sub: string }[] = [
  { mode: "cashier", label: "レジ入力", sub: "CASHIER" },
  { mode: "barista", label: "バリスタ（製造）", sub: "BARISTA" },
  { mode: "serve", label: "提供（お渡し）", sub: "SERVING" },
  { mode: "dashboard", label: "売上明細", sub: "SALES" },
  { mode: "period", label: "期間集計", sub: "ANALYTICS" },
  { mode: "settings", label: "設定", sub: "SETTINGS" },
];

function MainAppContent() {
  const [mode, setMode] = useState<Mode>("cashier");
  const [drawerOpen, setDrawerOpen] = useState(false);

  // 出店プロジェクト選択状態（null のときは専用ホーム画面を表示）
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [events, setEvents] = useState<EventDef[]>([]);
  const [isEventsLoading, setIsEventsLoading] = useState(true);
  const [legacyMenuDocIds, setLegacyMenuDocIds] = useState<string[]>([]);

  useEffect(() => {
    const saved = localStorage.getItem("cooffambers-active-event");
    if (saved) setSelectedEventId(saved);
  }, []);

  const chooseEvent = (id: string) => {
    setSelectedEventId(id);
    localStorage.setItem("cooffambers-active-event", id);
    setMode("cashier");
  };

  const exitToEventHome = () => {
    setSelectedEventId(null);
    localStorage.removeItem("cooffambers-active-event");
    setDrawerOpen(false);
  };

  const [allOrders, setAllOrders] = useState<Order[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<CatDef[]>(DEFAULT_CATEGORIES);
  const [useTicket, setUseTicket] = useState(false);
  const [showAvgTime, setShowAvgTime] = useState(false);

  const [isOrdersLoading, setIsOrdersLoading] = useState(true);
  const [isMenuLoading, setIsMenuLoading] = useState(true);
  const [ticketNumber, setTicketNumber] = useState("");

  const [soundOn, setSoundOn] = useState(false);
  useEffect(() => {
    setSoundOn(localStorage.getItem("cooffambers-notify-sound") !== "off");
  }, []);
  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    localStorage.setItem("cooffambers-notify-sound", next ? "on" : "off");
    if (next) playOrderChime();
  };

  const [authReady, setAuthReady] = useState(false);
  useEffect(() => ensureSignedIn(() => setAuthReady(true)), []);

  // 出店一覧の購読
  useEffect(() => {
    if (!authReady) return;
    const unsub = onSnapshot(doc(db, "config", "events"), (snap) => {
      const raw = snap.exists() ? (snap.data().events as EventDef[] | undefined) : undefined;
      setEvents(
        Array.isArray(raw)
          ? raw.map((e) => ({
              id: String(e.id),
              title: String(e.title),
              ...(e.subtitle ? { subtitle: String(e.subtitle) } : {}),
              ...(e.createdAt ? { createdAt: Number(e.createdAt) } : {}),
            }))
          : []
      );
      setIsEventsLoading(false);
    });
    return () => unsub();
  }, [authReady]);

  // 全注文の購読（出店プロジェクトごとの抽出＆旧データ検出）
  useEffect(() => {
    if (!authReady) return;
    setIsOrdersLoading(true);
    const q = query(collection(db, "orders"), orderBy("createdAt", "asc"));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const data: Order[] = [];
        snapshot.forEach((d) => data.push({ id: d.id, ...d.data() } as Order));
        setAllOrders(data);
        setIsOrdersLoading(false);
      },
      (error) => {
        console.error("Firestore Subscribe Error:", error);
        setIsOrdersLoading(false);
      }
    );
    return () => unsubscribe();
  }, [authReady]);

  // 旧形式の menus ドキュメントIDを検出（アーカイブ表示＆引き継ぎコピー用）
  useEffect(() => {
    if (!authReady) return;
    const unsub = onSnapshot(collection(db, "menus"), (snap) => {
      const ids: string[] = [];
      snap.forEach((d) => {
        if (!d.id.startsWith("evt_")) ids.push(d.id);
      });
      setLegacyMenuDocIds(ids.sort().reverse());
    });
    return () => unsub();
  }, [authReady]);

  const legacyEvents: EventDef[] = useMemo(() => {
    const known = new Set(events.map((e) => e.id));
    const keys = new Set<string>(legacyMenuDocIds);
    allOrders.forEach((o) => {
      const k = orderEventKey(o);
      if (k && !known.has(k) && !k.startsWith("evt_")) keys.add(k);
    });
    return Array.from(keys)
      .sort()
      .reverse()
      .map((id) => ({
        id,
        title: `旧データ (${id})`,
        isLegacy: true,
      }));
  }, [events, legacyMenuDocIds, allOrders]);

  const allEventsCombined = useMemo(() => [...events, ...legacyEvents], [events, legacyEvents]);

  // 選択中の出店に属する注文のみ抽出
  const orders = useMemo(() => {
    if (!selectedEventId) return [];
    return allOrders.filter((o) => orderEventKey(o) === selectedEventId);
  }, [allOrders, selectedEventId]);

  // 選択中の出店のメニュー購読
  useEffect(() => {
    if (!authReady || !selectedEventId) return;
    setIsMenuLoading(true);
    const menuRef = doc(db, "menus", selectedEventId);
    const unsubscribe = onSnapshot(menuRef, (docSnap) => {
      if (docSnap.exists()) {
        const rawItems = (docSnap.data().items || []) as RawMenuItem[];
        const safeItems: MenuItem[] = rawItems.map((item) => {
          const parsedPrice = parseToNumber(String(item.price ?? 0));
          const hotPrice = item.hotPrice != null ? parseToNumber(String(item.hotPrice)) : undefined;
          const icePrice = item.icePrice != null ? parseToNumber(String(item.icePrice)) : undefined;
          const hideInRegister = Boolean(item.hideInRegister);
          const isSet = Boolean(item.isSet);
          const setComponents = isSet ? parseSetComponents(item) : undefined;
          return {
            id: String(item.id),
            name: String(item.name),
            price: resolveBasePrice({ price: parsedPrice, hotPrice, icePrice }),
            category: String(item.category),
            soldOut: Boolean(item.soldOut),
            ...(hotPrice != null && { hotPrice }),
            ...(icePrice != null && { icePrice }),
            ...(item.stock != null && { stock: parseToNumber(String(item.stock)) }),
            ...(hideInRegister && { hideInRegister: true }),
            ...(isSet && {
              isSet: true,
              setComponents: setComponents ?? [],
            }),
          };
        });
        setMenuItems(safeItems);
        const rawCats = docSnap.data().categories as CatDef[] | undefined;
        setCategories(
          Array.isArray(rawCats) && rawCats.length
            ? rawCats.map((c) => ({ id: String(c.id), name: String(c.name), hasTemp: Boolean(c.hasTemp) }))
            : DEFAULT_CATEGORIES
        );
        setUseTicket(docSnap.data().useTicket || false);
        setShowAvgTime(docSnap.data().showAvgTime || false);
      } else {
        setMenuItems([]);
        setCategories(DEFAULT_CATEGORIES);
        setUseTicket(false);
        setShowAvgTime(false);
      }
      setIsMenuLoading(false);
    });
    return () => unsubscribe();
  }, [selectedEventId, authReady]);

  useEffect(() => {
    setTicketNumber("");
  }, [selectedEventId]);

  // 未選択時は専用ホーム画面を表示
  if (!selectedEventId) {
    return (
      <EventHomeView
        events={events}
        legacyEvents={legacyEvents}
        isEventsLoading={!authReady || isEventsLoading}
        onSelectEvent={chooseEvent}
      />
    );
  }

  const currentEvent = allEventsCombined.find((e) => e.id === selectedEventId);
  const currentEventTitle = currentEvent?.title ?? selectedEventId;
  const todayStr = new Date().toISOString().split("T")[0];

  const unmadeCount = orders.filter((o) => o.status === "pending" && o.items.some((i) => !i.prepared && !i.served)).length;
  const unservedCount = orders.filter((o) => o.status === "pending").length;
  const currentNav = NAV_ITEMS.find((n) => n.mode === mode) ?? NAV_ITEMS[0];

  return (
    <>
      <OrderNotifier key={selectedEventId} orders={orders} isOrdersLoading={isOrdersLoading} active={mode === "barista" || mode === "serve"} soundOn={soundOn} />
      <div className="min-h-screen bg-zinc-100 text-zinc-900 flex flex-col">
        <header className="bg-white border-b border-zinc-200 sticky top-0 z-40 h-14 flex items-center">
          <div className="w-full max-w-7xl mx-auto px-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => setDrawerOpen(true)}
                aria-label="メニューを開く"
                className="relative w-10 h-10 -ml-2 flex items-center justify-center rounded-lg text-zinc-800 hover:bg-zinc-100 active:scale-95 transition-all shrink-0"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-5 h-5">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
                {(unmadeCount > 0 || unservedCount > 0) && (
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-amber-600 ring-2 ring-white" />
                )}
              </button>

              <div className="flex items-baseline gap-2.5 min-w-0">
                <span className="text-base font-extrabold tracking-tight text-zinc-900 shrink-0">{currentNav.label}</span>
                <span className="hidden sm:inline text-[10px] font-bold tracking-[0.2em] text-zinc-400 shrink-0">{currentNav.sub}</span>
              </div>
            </div>

            {/* 現在選択中の出店タイトル＆切り替えボタン */}
            <button
              onClick={exitToEventHome}
              title="タップして出店一覧に戻る"
              className="flex items-center gap-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg px-3 py-1.5 text-xs font-bold transition-colors max-w-[55vw] sm:max-w-xs"
            >
              <span className="truncate">{currentEventTitle}</span>
              <span className="text-[10px] text-amber-400 shrink-0">切替 ▾</span>
            </button>
          </div>
        </header>

        {/* ドロワーメニュー */}
        <div
          aria-hidden={!drawerOpen}
          className={`fixed inset-0 z-50 flex transition-visibility duration-300 ${
            drawerOpen ? "visible pointer-events-auto" : "invisible pointer-events-none"
          }`}
        >
          <div
            onClick={() => setDrawerOpen(false)}
            className={`fixed inset-0 bg-zinc-950/40 backdrop-blur-[1px] transition-opacity duration-300 ease-out ${
              drawerOpen ? "opacity-100" : "opacity-0"
            }`}
          />

          <aside
            className={`relative w-72 max-w-[82vw] bg-white h-[100dvh] overflow-y-auto shadow-2xl border-r border-zinc-200 flex flex-col justify-between z-10 transform transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              drawerOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            <div>
              <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between sticky top-0 bg-white z-10">
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/logo.png"
                    alt="Cooffambers"
                    className="w-8 h-8 rounded-full object-cover ring-1 ring-zinc-200 bg-white shrink-0"
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                  <div className="leading-none">
                    <div className="text-sm font-extrabold tracking-tight text-zinc-900">Cooffambers</div>
                    <div className="text-[9px] font-bold uppercase tracking-[0.28em] text-zinc-400 mt-1">Point of Sale</div>
                  </div>
                </div>
                <button
                  onClick={() => setDrawerOpen(false)}
                  aria-label="メニューを閉じる"
                  className="w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 active:scale-95 transition-all"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-5 h-5">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <nav className="p-2.5 space-y-1">
                {NAV_ITEMS.map(({ mode: m, label, sub }, idx) => {
                  const isActive = mode === m;
                  const badgeCount = m === "barista" ? unmadeCount : m === "serve" ? unservedCount : 0;
                  return (
                    <button
                      key={m}
                      onClick={() => {
                        setMode(m);
                        setDrawerOpen(false);
                      }}
                      style={{ transitionDelay: drawerOpen ? `${idx * 35}ms` : "0ms" }}
                      className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-left transition-all duration-300 ease-out active:scale-[0.98] ${
                        drawerOpen ? "opacity-100 translate-x-0" : "opacity-0 -translate-x-3"
                      } ${
                        isActive ? "bg-zinc-900 text-white" : "text-zinc-700 hover:bg-zinc-100"
                      }`}
                    >
                      <div>
                        <div className="text-sm font-bold leading-tight">{label}</div>
                        <div className="text-[9px] font-bold tracking-[0.18em] text-zinc-400 mt-0.5">{sub}</div>
                      </div>
                      {badgeCount > 0 && (
                        <span
                          className={`min-w-[22px] h-[22px] px-1.5 rounded-full text-xs font-bold flex items-center justify-center tnum ${
                            isActive ? "bg-amber-500 text-zinc-950" : "bg-zinc-900 text-white"
                          }`}
                        >
                          {badgeCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="p-4 border-t border-zinc-200 bg-zinc-50 space-y-3 shrink-0">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-1">現在の出店</div>
                <div className="text-xs font-extrabold text-zinc-900 mb-2 truncate">{currentEventTitle}</div>
                <button
                  onClick={exitToEventHome}
                  className="w-full py-2 px-3 rounded-lg bg-white border border-zinc-300 hover:bg-zinc-100 text-xs font-bold text-zinc-800 transition-colors"
                >
                  ← 出店選択ホームへ戻る
                </button>
              </div>
              <div className="flex items-center justify-between text-xs text-zinc-500 pt-1">
                <span>新着通知音</span>
                <button
                  onClick={toggleSound}
                  className={`px-2.5 py-1 rounded font-bold text-[11px] border transition-colors ${
                    soundOn ? "bg-zinc-900 text-white border-zinc-900" : "bg-white text-zinc-500 border-zinc-300"
                  }`}
                >
                  {soundOn ? "ON" : "OFF"}
                </button>
              </div>
            </div>
          </aside>
        </div>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 py-4 sm:py-5">
          {!authReady && <Loading />}
          {authReady && mode === "cashier" && (
            <CashierView
              eventId={selectedEventId}
              selectedDate={todayStr}
              storeId={MAIN_STORE_ID}
              menuKey={selectedEventId}
              menuItems={menuItems.filter((m) => !m.hideInRegister)}
              categories={categories}
              isMenuLoading={isMenuLoading}
              useTicket={useTicket}
              showAvgTime={showAvgTime}
              orders={orders}
              ticketNumber={ticketNumber}
              setTicketNumber={setTicketNumber}
            />
          )}
          {authReady && mode === "barista" && (
            <BaristaView orders={orders} isOrdersLoading={isOrdersLoading} menuItems={menuItems} categories={categories} menuKey={selectedEventId} soundOn={soundOn} onToggleSound={toggleSound} />
          )}
          {authReady && mode === "serve" && (
            <ServeView orders={orders} isOrdersLoading={isOrdersLoading} />
          )}
          {authReady && mode === "dashboard" && (
            <DashboardView orders={orders} selectedDate={currentEventTitle} storeName={null} menuItems={menuItems} categories={categories} />
          )}
          {authReady && mode === "period" && (
            <PeriodView allEvents={allEventsCombined} currentEventId={selectedEventId} />
          )}
          {authReady && mode === "settings" && (
            <SettingsView
              menuKey={selectedEventId}
              stores={[]}
              storeId={MAIN_STORE_ID}
              onChangeStore={() => {}}
              menuItems={menuItems}
              categories={categories}
              useTicket={useTicket}
              showAvgTime={showAvgTime}
              currentEvent={currentEvent}
              onEventDeleted={exitToEventHome}
            />
          )}
        </main>
      </div>
    </>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <MainAppContent />
    </ToastProvider>
  );
}