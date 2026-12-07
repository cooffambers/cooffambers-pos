"use client";

import { useState, useMemo, useRef } from "react";
import { collection, addDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../lib/firebase";
import { MenuItem, CartItem, TempOption, Order, CatDef, DEFAULT_CATEGORIES } from "../lib/types";
import { baseItemId, formatElapsed } from "../lib/utils";
import { mutateMenu, getNormalizedSetComponents, expandStockConsumption } from "../lib/menu";
import { useToast } from "../lib/toast";
import { InfoTip } from "../lib/info";

function avgPrepSeconds(orders: Order[]): number | null {
  const cutoff = Date.now() - 30 * 60 * 1000;
  const durations: number[] = [];
  for (const o of orders) {
    if (o.status !== "completed" || o.handedAtRegister) continue;
    const c = o.createdAt?.seconds;
    const d = o.completedAt?.seconds;
    if (typeof c !== "number" || typeof d !== "number" || d < c) continue;
    if (d * 1000 < cutoff) continue;
    durations.push(d - c);
  }
  if (durations.length === 0) return null;
  return Math.round(durations.reduce((a, b) => a + b, 0) / durations.length);
}

export default function CashierView({
  eventId,
  selectedDate,
  storeId,
  menuKey,
  menuItems,
  categories = DEFAULT_CATEGORIES,
  isMenuLoading,
  useTicket,
  showAvgTime,
  orders,
  ticketNumber,
  setTicketNumber,
}: {
  eventId: string;
  selectedDate: string;
  storeId: string;
  menuKey: string;
  menuItems: MenuItem[];
  categories?: CatDef[];
  isMenuLoading: boolean;
  useTicket: boolean;
  showAvgTime: boolean;
  orders: Order[];
  ticketNumber: string;
  setTicketNumber: (val: string) => void;
}) {
  const { showToast, showError } = useToast();
  const [cart, setCart] = useState<CartItem[]>([]);
  const [receivedCash, setReceivedCash] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const submitLock = useRef(false);
  const [selectedCategory, setSelectedCategory] = useState<string>("すべて");
  const [handNow, setHandNow] = useState<boolean>(false);

  const avgSec = useMemo(() => (showAvgTime ? avgPrepSeconds(orders) : null), [showAvgTime, orders]);

  const activeCategory =
    selectedCategory === "すべて" || categories.some((c) => c.name === selectedCategory)
      ? selectedCategory
      : "すべて";

  const hasTempCategory = (catName: string) => {
    const cat = categories.find((c) => c.name === catName);
    return cat ? Boolean(cat.hasTemp) : false;
  };

  // 全カテゴリセット商品を含めて、カート内で消費されるベース商品ごとの総量を算出
  const cartQtyByBase = useMemo(() => {
    return expandStockConsumption(cart, menuItems);
  }, [cart, menuItems]);

  const menuById = useMemo(() => {
    const map = new Map<string, MenuItem>();
    for (const m of menuItems) map.set(m.id, m);
    return map;
  }, [menuItems]);

  // 単体商品・全カテゴリセット商品の双方に対応した残り提供可能数
  const remainingStock = (item: MenuItem): number | null => {
    if (item.isSet) {
      const comps = getNormalizedSetComponents(item);
      let minPossible: number | null =
        item.stock != null ? Math.max(0, item.stock - (cartQtyByBase[item.id] || 0)) : null;

      for (const comp of comps) {
        if (comp.quantity <= 0) continue;
        const target = menuById.get(comp.itemId);
        if (!target) continue;
        if (target.soldOut) return 0;
        if (target.stock != null) {
          const left = Math.max(0, target.stock - (cartQtyByBase[target.id] || 0));
          const possible = Math.floor((left + 1e-6) / comp.quantity);
          minPossible = minPossible === null ? possible : Math.min(minPossible, possible);
        }
      }
      return minPossible;
    }

    if (item.stock == null) return null;
    return Math.max(0, item.stock - (cartQtyByBase[item.id] || 0));
  };

  const addToCart = (item: MenuItem, temp?: TempOption) => {
    if (item.soldOut) return;
    const rem = remainingStock(item);
    if (rem !== null && rem <= 0) return;

    const unitPrice =
      temp === "Hot" && item.hotPrice != null ? item.hotPrice :
      temp === "Ice" && item.icePrice != null ? item.icePrice :
      item.price;
    const cartItemId = temp ? `${item.id}_${temp}` : item.id;
    const existingIndex = cart.findIndex((i) => i.id === cartItemId);
    if (existingIndex > -1) {
      const updated = [...cart];
      updated[existingIndex].quantity += 1;
      setCart(updated);
    } else {
      setCart([
        ...cart,
        {
          id: cartItemId,
          name: item.name,
          price: unitPrice,
          category: item.category,
          quantity: 1,
          ...(temp && { temperature: temp }),
        },
      ]);
    }
  };

  const updateQuantity = (id: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.id !== id) return item;
          if (delta > 0) {
            const menu = menuById.get(baseItemId(id));
            if (menu) {
              const rem = remainingStock(menu);
              if (rem !== null && rem <= 0) return item;
            }
          }
          return { ...item, quantity: item.quantity + delta };
        })
        .filter((item) => item.quantity > 0)
    );
  };

  const totalAmount = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const totalCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const receivedAmount = parseInt(receivedCash, 10) || 0;
  const changeAmount = receivedAmount - totalAmount;

  const handleCheckout = async () => {
    if (cart.length === 0 || submitLock.current) return;
    submitLock.current = true;
    setIsSubmitting(true);

    try {
      const itemsToSave = handNow
        ? cart.map((i) => ({ ...i, prepared: true, served: true }))
        : cart;

      const stockDeltas: { id: string; qty: number }[] = [];
      for (const [baseId, qty] of Object.entries(cartQtyByBase)) {
        const menu = menuById.get(baseId);
        if (menu && menu.stock != null && qty > 0) {
          stockDeltas.push({ id: baseId, qty });
        }
      }

      const trimmedTicket = useTicket ? ticketNumber.trim() || null : null;

      await addDoc(collection(db, "orders"), {
        orderNumber: orders.length + 1,
        items: itemsToSave,
        totalPrice: totalAmount,
        status: handNow ? "completed" : "pending",
        date: selectedDate,
        eventId,
        store: storeId,
        ticketNumber: trimmedTicket,
        ...(handNow && { handedAtRegister: true, completedAt: serverTimestamp() }),
        createdAt: serverTimestamp(),
      });

      if (stockDeltas.length > 0) {
        try {
          await mutateMenu(menuKey, { type: "consumeStock", deltas: stockDeltas });
        } catch (err) {
          console.error("在庫の減算に失敗:", err);
        }
      }

      setCart([]);
      setReceivedCash("");
      setHandNow(false);

      if (useTicket && trimmedTicket && /^\d+$/.test(trimmedTicket)) {
        setTicketNumber(String(parseInt(trimmedTicket, 10) + 1));
      } else {
        setTicketNumber("");
      }

      showToast(handNow ? "お会計・お渡し完了を記録しました" : "お会計完了！注文を送信しました");
    } catch (error) {
      console.error("送信エラー:", error);
      showError("送信に失敗しました。");
    } finally {
      submitLock.current = false;
      setIsSubmitting(false);
    }
  };

  const quickCashButtons = [100, 500, 1000, 2000, 5000, 10000];
  const visibleMenu = menuItems.filter((m) => !m.hideInRegister);
  const filteredMenu = activeCategory === "すべて" ? visibleMenu : visibleMenu.filter((m) => m.category === activeCategory);
  const categoryTabs = ["すべて", ...categories.map((c) => c.name)];

  return (
    <div className="flex flex-col lg:grid lg:grid-cols-12 gap-5 lg:items-start">
      {/* 左：メニュー一覧 */}
      <div className="lg:col-span-7 bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-5">
        <div className="flex items-center justify-between gap-2 mb-4 pb-2 border-b border-stone-200">
          <div className="flex gap-1.5 overflow-x-auto">
            {categoryTabs.map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                  activeCategory === cat ? "bg-stone-900 text-white" : "text-stone-500 hover:text-stone-900 hover:bg-stone-100"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
          {showAvgTime && (
            <span className="shrink-0 text-[11px] font-medium text-stone-500 bg-stone-100 border border-stone-200 rounded-md px-2.5 py-1 tnum" title="直近30分に提供完了した注文の、受注〜提供までの平均時間">
              平均待ち <strong className="font-mono font-bold text-stone-800">{avgSec == null ? "—" : formatElapsed(avgSec)}</strong>
            </span>
          )}
        </div>

        {isMenuLoading ? (
          <div className="py-20 text-center text-stone-400 text-sm">読み込み中…</div>
        ) : filteredMenu.length === 0 ? (
          <div className="py-20 text-center text-stone-400 text-sm border border-dashed border-stone-200 rounded-lg">
            メニューがありません。「設定」タブから商品を追加してください。
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {filteredMenu.map((item) => {
              const rem = remainingStock(item);
              const outOfStock = item.soldOut || (rem !== null && rem <= 0);
              const lowStock = !outOfStock && rem !== null && rem <= 3;
              const setComps = item.isSet ? getNormalizedSetComponents(item) : [];

              const stockBadge = item.soldOut ? (
                <span className="text-[10px] font-bold uppercase tracking-wider text-red-500">売切</span>
              ) : rem !== null ? (
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded tnum ${
                  rem === 0 ? "bg-red-100 text-red-600" : lowStock ? "bg-amber-100 text-amber-700" : "bg-stone-100 text-stone-500"
                }`}>
                  残{rem}
                </span>
              ) : null;

              const setSummary =
                item.isSet && setComps.length > 0 ? (
                  <div className="text-[11px] text-stone-400 mt-1 line-clamp-2 leading-snug">
                    {setComps
                      .map((c) => {
                        const target = menuById.get(c.itemId);
                        if (!target) return null;
                        return c.quantity === 1 ? target.name : `${target.name}×${c.quantity}`;
                      })
                      .filter(Boolean)
                      .join(" / ")}
                  </div>
                ) : null;

              const needsTemp = hasTempCategory(item.category);

              if (needsTemp) {
                const hotP = item.hotPrice ?? item.price;
                const iceP = item.icePrice ?? item.price;
                const samePrice = hotP === iceP;
                return (
                  <div
                    key={item.id}
                    className={`rounded-lg p-3.5 border transition-colors flex flex-col justify-between gap-2 ${
                      outOfStock ? "bg-stone-50 border-stone-200 opacity-55" : "bg-white border-stone-200"
                    }`}
                  >
                    <div>
                      <div className="flex justify-between items-start gap-1">
                        <span className={`text-sm font-medium leading-snug ${outOfStock ? "line-through text-stone-400" : "text-stone-900"}`}>{item.name}</span>
                        {stockBadge}
                      </div>
                      {setSummary}
                      {samePrice && <div className="text-sm font-semibold font-mono text-stone-500 mt-1 tnum">¥{hotP.toLocaleString()}</div>}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        onClick={() => addToCart(item, "Hot")}
                        disabled={outOfStock}
                        className="py-1.5 rounded-md text-xs font-bold bg-red-50 text-red-600 hover:bg-red-600 hover:text-white active:scale-[0.97] transition-all disabled:opacity-40 disabled:pointer-events-none flex flex-col items-center leading-tight"
                      >
                        <span>HOT</span>
                        {!samePrice && <span className="text-[10px] font-mono font-normal opacity-80 tnum">¥{hotP.toLocaleString()}</span>}
                      </button>
                      <button
                        onClick={() => addToCart(item, "Ice")}
                        disabled={outOfStock}
                        className="py-1.5 rounded-md text-xs font-bold bg-blue-50 text-blue-600 hover:bg-blue-600 hover:text-white active:scale-[0.97] transition-all disabled:opacity-40 disabled:pointer-events-none flex flex-col items-center leading-tight"
                      >
                        <span>ICE</span>
                        {!samePrice && <span className="text-[10px] font-mono font-normal opacity-80 tnum">¥{iceP.toLocaleString()}</span>}
                      </button>
                    </div>
                  </div>
                );
              }
              return (
                <button
                  key={item.id}
                  onClick={() => addToCart(item)}
                  disabled={outOfStock}
                  className={`text-left rounded-lg p-3.5 border transition-all flex flex-col justify-between min-h-[96px] ${
                    outOfStock
                      ? "bg-stone-50 border-stone-200 opacity-55 cursor-not-allowed"
                      : "bg-white border-stone-200 hover:border-[#a8823f] hover:shadow-sm active:scale-[0.98]"
                  }`}
                >
                  <div className="w-full">
                    <div className="flex justify-between items-start gap-1 w-full">
                      <span className={`text-sm font-medium leading-snug ${outOfStock ? "line-through text-stone-400" : "text-stone-900"}`}>{item.name}</span>
                      {stockBadge}
                    </div>
                    {setSummary}
                  </div>
                  <div className="text-sm font-semibold font-mono text-stone-600 mt-3 tnum">¥{item.price.toLocaleString()}</div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 右：お会計 */}
      <div className="lg:col-span-5 bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-5 flex flex-col lg:sticky lg:top-[76px]">
        <div className="flex justify-between items-center pb-3 border-b border-stone-200 mb-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-stone-800">お会計</h2>
            {totalCount > 0 && <span className="text-[11px] font-mono text-stone-400 tnum">{totalCount}点</span>}
          </div>
          {cart.length > 0 && (
            <button onClick={() => setCart([])} className="text-xs text-stone-400 hover:text-red-500 transition-colors">
              クリア
            </button>
          )}
        </div>

        {/* カート明細 */}
        <div className="min-h-[120px] max-h-[300px] overflow-y-auto mb-3">
          {cart.length === 0 ? (
            <div className="h-[120px] flex items-center justify-center text-stone-300 text-xs">
              左のメニューをタップして商品を追加
            </div>
          ) : (
            <div className="divide-y divide-stone-100">
              {cart.map((item) => {
                const menu = menuById.get(baseItemId(item.id));
                const rem = menu ? remainingStock(menu) : null;
                const atMax = rem !== null && rem <= 0;
                return (
                  <div key={item.id} className="flex justify-between items-center py-2.5 gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {item.temperature && (
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            item.temperature === "Hot" ? "bg-red-100 text-red-600" : "bg-blue-100 text-blue-600"
                          }`}>
                            {item.temperature === "Hot" ? "HOT" : "ICE"}
                          </span>
                        )}
                        <span className="text-sm font-medium text-stone-800 truncate">{item.name}</span>
                      </div>
                      <div className="text-xs font-mono text-stone-400 mt-0.5 tnum">
                        ¥{item.price.toLocaleString()} × {item.quantity} = ¥{(item.price * item.quantity).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button onClick={() => updateQuantity(item.id, -1)} className="w-7 h-7 rounded-md bg-stone-100 hover:bg-stone-200 text-stone-600 font-bold text-sm flex items-center justify-center">−</button>
                      <span className="w-5 text-center font-semibold font-mono text-sm tnum">{item.quantity}</span>
                      <button
                        onClick={() => updateQuantity(item.id, 1)}
                        disabled={atMax}
                        className="w-7 h-7 rounded-md bg-stone-100 hover:bg-stone-200 text-stone-600 font-bold text-sm flex items-center justify-center disabled:opacity-30 disabled:pointer-events-none"
                      >+</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 計算・確定エリア */}
        <div className="pt-3 border-t border-stone-200 space-y-3">
          {useTicket && (
            <div className="flex items-center justify-between bg-stone-50 px-3 py-2 rounded-lg border border-stone-200">
              <span className="text-xs font-medium text-stone-600 flex items-center gap-1">
                整理番号
                <InfoTip text="数字だけを入れると、お会計後に自動で次の番号（+1）に進みます。" align="left" />
              </span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="番号入力"
                value={ticketNumber}
                onChange={(e) => setTicketNumber(e.target.value)}
                className="w-24 text-right font-semibold text-base font-mono bg-white border border-stone-300 rounded px-2 py-0.5 focus:outline-none focus:border-[#a8823f] tnum"
              />
            </div>
          )}

          {/* 合計 */}
          <div className="flex justify-between items-baseline">
            <span className="text-xs font-medium text-stone-400">合計</span>
            <span className="text-3xl font-bold font-mono text-stone-900 tnum">¥{totalAmount.toLocaleString()}</span>
          </div>

          {/* 預かり金 */}
          <div>
            <div className="flex items-center bg-stone-50 border border-stone-300 rounded-lg focus-within:border-[#a8823f] overflow-hidden">
              <span className="px-3 text-stone-400 font-mono text-sm">¥</span>
              <input
                type="number"
                placeholder="預かり金額"
                value={receivedCash}
                onChange={(e) => setReceivedCash(e.target.value)}
                className="w-full py-2 pr-3 bg-transparent focus:outline-none text-right font-mono font-semibold text-base tnum"
              />
              {receivedCash && (
                <button onClick={() => setReceivedCash("")} className="px-2.5 text-stone-400 hover:text-stone-600 text-xs">
                  ✕
                </button>
              )}
            </div>
            <div className="grid grid-cols-6 gap-1 mt-1.5">
              {quickCashButtons.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => setReceivedCash(String(receivedAmount + amount))}
                  className="bg-stone-100 hover:bg-stone-200 text-stone-600 py-1.5 rounded text-[11px] font-mono font-medium transition-colors tnum"
                >
                  +{amount >= 1000 ? `${amount / 1000}k` : amount}
                </button>
              ))}
            </div>
          </div>

          {/* お釣り */}
          <div className={`flex justify-between items-baseline px-3.5 py-2.5 rounded-lg border ${
            receivedAmount > 0 && changeAmount < 0
              ? "bg-red-50 border-red-200 text-red-600"
              : receivedAmount > 0 && changeAmount >= 0
              ? "bg-emerald-50 border-emerald-200 text-emerald-700"
              : "bg-stone-50 border-stone-200 text-stone-300"
          }`}>
            <span className="text-xs font-medium">
              {receivedAmount > 0 && changeAmount < 0 ? "不足" : "お釣り"}
            </span>
            <span className="text-xl font-bold font-mono tnum">
              {receivedAmount > 0 ? `¥${Math.abs(changeAmount).toLocaleString()}` : "¥0"}
            </span>
          </div>

          {/* レジ手渡しオプション */}
          <label className="flex items-center justify-between px-3 py-2 rounded-lg bg-stone-50 border border-stone-200 cursor-pointer select-none">
            <span className="text-xs font-medium text-stone-600 flex items-center gap-1">
              その場で手渡し（抽出不要）
              <InfoTip text="物販・焼き菓子など、キッチンで作らずレジでそのまま渡せる商品だけのときにオンにします。提供一覧には流れず、売上だけ記録されます。" align="left" />
            </span>
            <input
              type="checkbox"
              checked={handNow}
              onChange={(e) => setHandNow(e.target.checked)}
              className="w-4 h-4 accent-stone-900 rounded cursor-pointer"
            />
          </label>

          {/* 確定ボタン */}
          <button
            onClick={handleCheckout}
            disabled={cart.length === 0 || isSubmitting || (receivedAmount > 0 && changeAmount < 0)}
            className="w-full py-3.5 rounded-lg font-semibold text-sm transition-all bg-stone-900 text-white hover:bg-stone-800 active:scale-[0.99] disabled:bg-stone-200 disabled:text-stone-400 disabled:cursor-not-allowed"
          >
            {isSubmitting ? "処理中..." : handNow ? "お会計＆手渡し完了" : "お会計を確定"}
          </button>
        </div>
      </div>
    </div>
  );
}