"use client";

import { useState, useMemo, useEffect } from "react";
import { collection, addDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../lib/firebase";
import { CartItem, MenuItem, Order, CatDef, TempOption } from "../lib/types";
import { computeCompletion, formatElapsed, baseItemId } from "../lib/utils";
import { mutateMenu } from "../lib/menu";
import { useToast } from "../lib/toast";

// ==========================================
// レジ入力（CashierView）
// 現場改善：
// - 会計側のスクロールしづらさを解消（カート領域の柔軟拡張）
// - 整理番号は自動採番を廃止し、毎回テンキーで明示入力（誤打防止）
// - 装飾を削ぎ落としたプロ仕様ロースタリーUI
// ==========================================
export default function CashierView({
  selectedDate,
  storeId,
  menuKey,
  menuItems,
  categories,
  isMenuLoading,
  useTicket,
  showAvgTime,
  orders,
  ticketNumber,
  setTicketNumber,
}: {
  selectedDate: string;
  storeId: string;
  menuKey: string;
  menuItems: MenuItem[];
  categories: CatDef[];
  isMenuLoading: boolean;
  useTicket: boolean;
  showAvgTime: boolean;
  orders: Order[];
  ticketNumber: string;
  setTicketNumber: (value: string) => void;
}) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cashReceived, setCashReceived] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeInput, setActiveInput] = useState<"cash" | "ticket">(useTicket ? "ticket" : "cash");

  useEffect(() => {
    setActiveInput(useTicket ? "ticket" : "cash");
  }, [useTicket]);

  const { showError, showToast } = useToast();

  const RECENT_WINDOW_MS = 30 * 60 * 1000;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const completion = useMemo(() => computeCompletion(orders, { sinceMs: now - RECENT_WINDOW_MS }), [orders, now, RECENT_WINDOW_MS]);

  const cartQtyByBase = useMemo(() => {
    const map: Record<string, number> = {};
    cart.forEach((ci) => {
      const base = baseItemId(ci.id);
      map[base] = (map[base] || 0) + ci.quantity;
    });
    return map;
  }, [cart]);

  const remainingOf = (item: MenuItem): number | null =>
    item.stock == null ? null : Math.max(0, item.stock - (cartQtyByBase[item.id] || 0));

  const addToCart = (item: MenuItem, temp?: TempOption) => {
    if (item.soldOut) return;
    if (item.stock != null && (cartQtyByBase[item.id] || 0) >= item.stock) return;
    const price = temp === "Hot" ? (item.hotPrice ?? item.price) : temp === "Ice" ? (item.icePrice ?? item.price) : item.price;
    const cartItemId = `${item.id}-${temp ?? "none"}`;

    setCart((prev) => {
      const existingIndex = prev.findIndex((i) => i.id === cartItemId);
      if (existingIndex > -1) {
        const newCart = [...prev];
        newCart[existingIndex] = { ...newCart[existingIndex], quantity: newCart[existingIndex].quantity + 1 };
        return newCart;
      }
      return [
        ...prev,
        { id: cartItemId, name: item.name, price, category: item.category, quantity: 1, ...(temp && { temperature: temp }) },
      ];
    });
  };

  const updateQuantity = (cartItemId: string, delta: number) => {
    if (delta > 0) {
      const base = baseItemId(cartItemId);
      const menuItem = menuItems.find((m) => m.id === base);
      if (menuItem?.stock != null && (cartQtyByBase[base] || 0) >= menuItem.stock) {
        showError("在庫の上限に達しています");
        return;
      }
    }
    setCart((prev) =>
      prev
        .map((item) => (item.id === cartItemId ? { ...item, quantity: item.quantity + delta } : item))
        .filter((item) => item.quantity > 0)
    );
  };

  // レジでその場でお渡し済み（お菓子など。バリスタの製造工程・提供待ちをスキップ）
  const toggleServed = (cartItemId: string) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.id !== cartItemId) return item;
        const nextServed = !item.served;
        return { ...item, served: nextServed, prepared: nextServed };
      })
    );
  };

  const getCartQuantity = (itemId: string, temp?: TempOption) => {
    const cartItemId = `${itemId}-${temp ?? "none"}`;
    const item = cart.find((i) => i.id === cartItemId);
    return item ? item.quantity : 0;
  };

  const handleKeypad = (val: string) => {
    if (activeInput === "cash") {
      if (val === "BS") {
        if (cashReceived !== null) {
          const str = cashReceived.toString();
          setCashReceived(str.length > 1 ? Number(str.slice(0, -1)) : null);
        }
      } else {
        const currentStr = cashReceived === null ? "" : cashReceived.toString();
        const newStr = currentStr + val;
        if (newStr.length <= 7) setCashReceived(Number(newStr));
      }
    } else if (activeInput === "ticket") {
      if (val === "BS") {
        setTicketNumber(ticketNumber.slice(0, -1));
      } else {
        if (ticketNumber.length < 4) setTicketNumber(ticketNumber + val);
      }
    }
  };

  const totalAmount = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const totalCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const changeAmount = cashReceived === null ? 0 : cashReceived - totalAmount;
  const isShortOfCash = cashReceived !== null && changeAmount < 0;

  const QUICK_CASH = [1000, 5000, 10000];

  const handleCheckout = async () => {
    if (isSubmitting || cart.length === 0) return;
    const submittedTicket = useTicket ? ticketNumber.trim() : null;
    if (useTicket && !submittedTicket) {
      showError("整理番号を打ち込んでください");
      setActiveInput("ticket");
      return;
    }
    if (cashReceived === null) {
      showError("お預かり金額を入力してください");
      setActiveInput("cash");
      return;
    }
    if (isShortOfCash) {
      showError("お預かり金額が足りません");
      return;
    }

    setIsSubmitting(true);
    try {
      const shortOrderNumber = orders.reduce((max, o) => Math.max(max, o.orderNumber || 0), 0) + 1;
      const change = (cashReceived ?? 0) - totalAmount;
      const allHanded = cart.every((i) => i.served);
      await addDoc(collection(db, "orders"), {
        orderNumber: shortOrderNumber,
        items: cart,
        totalPrice: totalAmount,
        status: allHanded ? "completed" : "pending",
        date: selectedDate,
        store: storeId,
        createdAt: serverTimestamp(),
        ticketNumber: submittedTicket,
        ...(allHanded && { completedAt: serverTimestamp(), handedAtRegister: true }),
      });

      const stockDeltas = Object.entries(cartQtyByBase)
        .filter(([baseId]) => menuItems.find((m) => m.id === baseId)?.stock != null)
        .map(([baseId, qty]) => ({ id: baseId, qty }));
      if (stockDeltas.length > 0) {
        try {
          await mutateMenu(menuKey, { type: "consumeStock", deltas: stockDeltas });
        } catch (e) {
          console.error("在庫減算エラー:", e);
          showError("注文は登録されましたが、在庫数の更新に失敗しました。");
        }
      }

      setCart([]);
      setCashReceived(null);
      // 整理番号は自動採番せずクリアし、次回も必ず手入力させる
      setTicketNumber("");
      setActiveInput(useTicket ? "ticket" : "cash");
      showToast(`受付完了${submittedTicket ? `（No. ${submittedTicket}）` : ""}${allHanded ? "・全品受渡済" : ""}${change > 0 ? ` / お釣り ¥${change.toLocaleString()}` : ""}`);
    } catch (e) {
      console.error(e);
      showError("通信エラーが発生しました。再試行してください。");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isMenuLoading) return <div className="text-center py-24 text-zinc-400 text-sm tracking-wide">メニューを読み込み中…</div>;
  if (menuItems.length === 0)
    return (
      <div className="text-center py-20 bg-white rounded-lg border border-zinc-200 text-zinc-500 text-sm">
        メニューが設定されていません。左上のメニューから「設定」を開いて商品を追加してください。
      </div>
    );

  return (
    <div className="space-y-4">
      <style dangerouslySetInnerHTML={{
        __html: `
          @keyframes badge-pop {
            0% { transform: scale(0.8); }
            40% { transform: scale(1.3); }
            100% { transform: scale(1); }
          }
          .animate-pop {
            animation: badge-pop 0.22s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards;
          }
        `
      }} />

      {/* コンパクトなステータス計器（設定でONのときのみ表示） */}
      {showAvgTime && (
        <div className="bg-white rounded-lg border border-zinc-200 px-4 py-2.5 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-400">
            AVG PREP TIME <span className="font-normal text-zinc-400 ml-1">直近30分</span>
          </span>
          {completion.avgSec === null ? (
            <span className="text-xs font-mono text-zinc-400">— : —</span>
          ) : (
            <span className="text-sm font-bold text-zinc-900 tnum">
              {formatElapsed(completion.avgSec)}
              <span className="text-xs text-zinc-400 font-normal ml-1.5">({completion.count}件)</span>
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 左側：商品メニュー（7カラム） */}
        <div className="lg:col-span-7 space-y-6">
          {categories.map((category) => {
            const itemsInCategory = menuItems.filter((item) => item.category === category.name);
            if (itemsInCategory.length === 0) return null;

            return (
              <section key={category.id}>
                <div className="flex items-center gap-2 mb-2.5 px-0.5">
                  <h2 className="text-xs font-extrabold uppercase tracking-[0.14em] text-zinc-500">{category.name}</h2>
                  <div className="h-px flex-1 bg-zinc-200" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {itemsInCategory.map((item) => {
                    const hasHot = item.hotPrice != null;
                    const hasIce = item.icePrice != null;
                    const hasTemp = hasHot || hasIce;

                    const hotQty = hasHot ? getCartQuantity(item.id, "Hot") : 0;
                    const iceQty = hasIce ? getCartQuantity(item.id, "Ice") : 0;
                    const normalQty = !hasTemp ? getCartQuantity(item.id) : 0;
                    const isSelectedAny = hotQty > 0 || iceQty > 0 || normalQty > 0;

                    const remaining = remainingOf(item);
                    const outOfStock = remaining === 0;
                    const unavailable = item.soldOut || outOfStock;

                    const stockBadge =
                      remaining !== null && !item.soldOut ? (
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 tnum ${outOfStock ? "bg-red-100 text-red-700" : remaining <= 5 ? "bg-amber-100 text-amber-800" : "bg-zinc-100 text-zinc-500"}`}>
                          {outOfStock ? "SOLD OUT" : `残 ${remaining}`}
                        </span>
                      ) : null;

                    if (hasTemp) {
                      return (
                        <div
                          key={item.id}
                          className={`flex flex-col bg-white border rounded-lg overflow-hidden transition-all ${
                            unavailable
                              ? "border-zinc-200 opacity-50"
                              : isSelectedAny
                              ? "border-zinc-900 ring-1 ring-zinc-900"
                              : "border-zinc-200 hover:border-zinc-300"
                          }`}
                        >
                          <div className="px-3.5 pt-3 pb-2 flex justify-between items-start gap-2">
                            <span className={`text-sm font-bold leading-snug ${item.soldOut ? "text-zinc-400 line-through" : "text-zinc-900"}`}>
                              {item.name}
                            </span>
                            {item.soldOut ? <span className="text-[10px] font-bold text-zinc-400 shrink-0">品切</span> : stockBadge}
                          </div>

                          <div className="grid grid-cols-2 divide-x divide-zinc-200 border-t border-zinc-100 mt-auto">
                            {hasHot ? (
                              <button
                                onClick={() => addToCart(item, "Hot")}
                                disabled={unavailable}
                                className={`flex items-center justify-between px-3 py-2.5 transition-colors disabled:cursor-not-allowed ${
                                  hotQty > 0 ? "bg-amber-50/90" : "bg-white hover:bg-zinc-50 active:bg-zinc-100"
                                }`}
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="w-1.5 h-3.5 rounded-full bg-amber-600" />
                                  <span className="text-[11px] font-extrabold tracking-wider text-amber-800">HOT</span>
                                  {hotQty > 0 && (
                                    <span key={hotQty} className="animate-pop bg-zinc-900 text-white text-[10px] font-bold h-4 min-w-[16px] px-1 flex items-center justify-center rounded-full tnum">
                                      {hotQty}
                                    </span>
                                  )}
                                </div>
                                <span className="text-xs font-bold text-zinc-700 tnum">¥{item.hotPrice!.toLocaleString()}</span>
                              </button>
                            ) : (
                              <div className="bg-zinc-50/60" />
                            )}

                            {hasIce ? (
                              <button
                                onClick={() => addToCart(item, "Ice")}
                                disabled={unavailable}
                                className={`flex items-center justify-between px-3 py-2.5 transition-colors disabled:cursor-not-allowed ${
                                  iceQty > 0 ? "bg-sky-50/90" : "bg-white hover:bg-zinc-50 active:bg-zinc-100"
                                }`}
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="w-1.5 h-3.5 rounded-full bg-sky-600" />
                                  <span className="text-[11px] font-extrabold tracking-wider text-sky-800">ICE</span>
                                  {iceQty > 0 && (
                                    <span key={iceQty} className="animate-pop bg-zinc-900 text-white text-[10px] font-bold h-4 min-w-[16px] px-1 flex items-center justify-center rounded-full tnum">
                                      {iceQty}
                                    </span>
                                  )}
                                </div>
                                <span className="text-xs font-bold text-zinc-700 tnum">¥{item.icePrice!.toLocaleString()}</span>
                              </button>
                            ) : (
                              <div className="bg-zinc-50/60" />
                            )}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <button
                        key={item.id}
                        onClick={() => addToCart(item)}
                        disabled={unavailable}
                        className={`flex flex-col justify-between px-3.5 py-3 bg-white border rounded-lg text-left transition-all min-h-[76px] ${
                          unavailable
                            ? "border-zinc-200 opacity-50 cursor-not-allowed"
                            : normalQty > 0
                            ? "border-zinc-900 ring-1 ring-zinc-900 bg-zinc-50/50"
                            : "border-zinc-200 hover:border-zinc-300 active:scale-[0.99]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 w-full">
                          <span className={`text-sm font-bold leading-snug ${item.soldOut ? "text-zinc-400 line-through" : "text-zinc-900"}`}>
                            {item.name}
                          </span>
                          {normalQty > 0 && (
                            <span key={normalQty} className="animate-pop bg-zinc-900 text-white text-[11px] font-bold h-5 min-w-[20px] px-1.5 flex items-center justify-center rounded-full shrink-0 tnum">
                              {normalQty}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between w-full mt-2 pt-1.5 border-t border-zinc-100">
                          {item.soldOut ? (
                            <span className="text-[10px] font-bold text-zinc-400">品切</span>
                          ) : stockBadge ? (
                            stockBadge
                          ) : (
                            <span className="text-[10px] font-semibold text-zinc-400 tracking-wider uppercase">{category.name}</span>
                          )}
                          <span className="text-sm font-bold text-zinc-800 tnum">¥{item.price.toLocaleString()}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        {/* 右側：会計・伝票パネル（5カラム・スクロール改善） */}
        <div className="lg:col-span-5 bg-white rounded-lg border border-zinc-200 lg:sticky lg:top-[72px] flex flex-col">
          {/* 1. 整理番号 ＆ お預かり金額 入力ボックス */}
          <div className="p-4 border-b border-zinc-200 bg-zinc-50/70 grid grid-cols-12 gap-2.5">
            {useTicket && (
              <div className="col-span-5">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-zinc-500">整理番号</label>
                  {!ticketNumber && <span className="text-[9px] font-bold text-amber-700">必須</span>}
                </div>
                <div
                  onClick={() => setActiveInput("ticket")}
                  className={`h-12 px-3 rounded-md border cursor-pointer flex items-center justify-between transition-all ${
                    activeInput === "ticket"
                      ? "border-zinc-900 ring-2 ring-zinc-900/15 bg-white"
                      : ticketNumber
                      ? "border-zinc-300 bg-white"
                      : "border-amber-400 bg-amber-50/40"
                  }`}
                >
                  <span className="text-xs font-bold text-zinc-400">No.</span>
                  <span className={`text-xl font-extrabold tnum ${ticketNumber ? "text-zinc-900" : "text-zinc-300"}`}>
                    {ticketNumber || "---"}
                  </span>
                </div>
              </div>
            )}

            <div className={useTicket ? "col-span-7" : "col-span-12"}>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-zinc-500">お預かり金額</label>
                {activeInput === "cash" && <span className="text-[9px] font-bold text-zinc-400">テンキー入力中</span>}
              </div>
              <div
                onClick={() => setActiveInput("cash")}
                className={`h-12 px-3 rounded-md border cursor-pointer flex items-center justify-between transition-all ${
                  activeInput === "cash" ? "border-zinc-900 ring-2 ring-zinc-900/15 bg-white" : "border-zinc-300 bg-white"
                }`}
              >
                <span className="text-sm font-bold text-zinc-400">¥</span>
                <span className={`text-xl font-extrabold tnum ${cashReceived === null ? "text-zinc-300" : "text-zinc-900"}`}>
                  {cashReceived === null ? "0" : cashReceived.toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          {/* 2. 選択中の商品リスト（高さを広げ、スムーズにスクロール可能に） */}
          <div className="p-4 border-b border-zinc-200">
            <div className="flex justify-between items-center mb-2.5">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-zinc-400">
                ORDER ITEMS {totalCount > 0 && `(${totalCount}点)`}
              </span>
              {cart.length > 0 && (
                <button
                  onClick={() => setCart([])}
                  className="text-[11px] font-bold text-zinc-400 hover:text-red-600 transition-colors"
                >
                  全クリア
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="py-8 text-center text-xs font-medium text-zinc-400 border border-dashed border-zinc-200 rounded-md">
                左のメニューから商品を選択してください
              </div>
            ) : (
              <div className="space-y-2 max-h-[34vh] overflow-y-auto pr-1">
                {cart.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 py-1.5 border-b border-zinc-100 last:border-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {item.temperature && (
                          <span className={`text-[9px] px-1.5 py-0.5 rounded font-extrabold tracking-wider shrink-0 ${item.temperature === "Hot" ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"}`}>
                            {item.temperature === "Hot" ? "HOT" : "ICE"}
                          </span>
                        )}
                        <span className="text-xs font-bold text-zinc-800 truncate">{item.name}</span>
                      </div>
                      <div className="text-[11px] text-zinc-400 tnum mt-0.5">¥{(item.price * item.quantity).toLocaleString()}</div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => toggleServed(item.id)}
                        title="その場で手渡し済み（バリスタ・提供画面に出ません）"
                        className={`text-[10px] font-bold px-2 h-7 rounded border transition-colors mr-1 ${
                          item.served
                            ? "bg-emerald-600 border-emerald-600 text-white"
                            : "bg-white border-zinc-200 text-zinc-400 hover:border-zinc-400 hover:text-zinc-700"
                        }`}
                      >
                        {item.served ? "受渡済" : "手渡"}
                      </button>
                      <button
                        onClick={() => updateQuantity(item.id, -1)}
                        className="w-7 h-7 rounded border border-zinc-200 text-zinc-600 font-bold hover:bg-zinc-100 active:scale-95"
                      >
                        −
                      </button>
                      <span className="w-6 text-center text-xs font-extrabold text-zinc-900 tnum">{item.quantity}</span>
                      <button
                        onClick={() => updateQuantity(item.id, 1)}
                        className="w-7 h-7 rounded border border-zinc-200 text-zinc-600 font-bold hover:bg-zinc-100 active:scale-95"
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 3. 金額サマリー ＆ テンキー ＆ 確定ボタン */}
          <div className="p-4 space-y-3">
            <div className="flex justify-between items-baseline">
              <span className="text-xs font-bold text-zinc-500">合計金額</span>
              <span className="text-2xl font-extrabold tnum text-zinc-900">¥{totalAmount.toLocaleString()}</span>
            </div>

            <div className="grid grid-cols-5 gap-1">
              <button
                onClick={() => {
                  setCashReceived(totalAmount);
                  setActiveInput("cash");
                }}
                disabled={totalAmount === 0}
                className="col-span-2 py-2 text-xs font-extrabold text-zinc-900 bg-amber-100 hover:bg-amber-200/80 rounded disabled:opacity-40 transition-colors"
              >
                ぴったり
              </button>
              {QUICK_CASH.map((amt) => (
                <button
                  key={amt}
                  onClick={() => {
                    setCashReceived((prev) => (prev ?? 0) + amt);
                    setActiveInput("cash");
                  }}
                  className="py-2 text-[11px] font-bold text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded tnum transition-colors"
                >
                  +{amt / 1000}k
                </button>
              ))}
            </div>

            {/* 自作テンキー */}
            <div className="grid grid-cols-3 gap-1.5">
              {["7", "8", "9", "4", "5", "6", "1", "2", "3", "0", "00", "BS"].map((key) => (
                <button
                  key={key}
                  onClick={() => handleKeypad(key)}
                  className="py-2.5 text-lg font-bold text-zinc-800 bg-zinc-50 border border-zinc-200 rounded-md hover:bg-zinc-100 active:bg-zinc-200 active:scale-[0.97] transition-all tnum flex items-center justify-center"
                >
                  {key === "BS" ? "⌫" : key}
                </button>
              ))}
            </div>

            <div className="flex justify-between items-center pt-2 border-t border-zinc-200">
              <span className="text-xs font-bold text-zinc-500">お釣り</span>
              <span className={`text-xl font-extrabold tnum ${isShortOfCash ? "text-red-600" : "text-zinc-900"}`}>
                ¥{cashReceived === null ? "0" : changeAmount.toLocaleString()}
              </span>
            </div>

            <button
              onClick={handleCheckout}
              disabled={cart.length === 0 || isSubmitting || (useTicket && !ticketNumber.trim()) || cashReceived === null || isShortOfCash}
              className="w-full py-3.5 bg-zinc-900 hover:bg-zinc-800 text-white font-bold text-base tracking-wide rounded-lg transition-all active:scale-[0.99] disabled:bg-zinc-200 disabled:text-zinc-400 disabled:cursor-not-allowed"
            >
              {isSubmitting
                ? "送信中…"
                : useTicket && !ticketNumber.trim()
                ? "整理番号を入力してください"
                : cashReceived === null
                ? "お預かり金額を入力してください"
                : isShortOfCash
                ? "お預かり金額が不足しています"
                : "会計を確定する"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}