"use client";

import { useState, useMemo, useEffect } from "react";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import { Order, CartItem, MenuItem, CatDef } from "../lib/types";
import { formatElapsed, elapsedUrgency } from "../lib/utils";
import { mutateMenu } from "../lib/menu";
import { useToast } from "../lib/toast";

// ==========================================
// バリスタ画面（BaristaView - 製造専用）
// 現場改善：
// - 製造タスクを「ドリンク / フード / その他」に分けて表示
// - 同じ商品が2つ以上のとき「× 2」を大きく強調表示して見落とし防止
// - 各商品に「作り完了」ボタンを設置（お渡しは別画面の ServeView で管理）
// ==========================================
export default function BaristaView({
  orders,
  isOrdersLoading,
  menuItems,
  categories,
  menuKey,
  soundOn,
  onToggleSound,
}: {
  orders: Order[];
  isOrdersLoading: boolean;
  menuItems: MenuItem[];
  categories: CatDef[];
  menuKey: string;
  soundOn: boolean;
  onToggleSound: () => void;
}) {
  const { showError, showToast } = useToast();
  const [showSoldOutPanel, setShowSoldOutPanel] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // まだ「作り完了」になっていない商品を含む注文だけを抽出
  const unmadeOrders = useMemo(
    () => orders.filter((o) => o.status === "pending" && o.items.some((it) => !it.prepared && !it.served)),
    [orders]
  );

  // 商品ごとの「作り完了（prepared）」トグル
  const handleTogglePrepared = async (order: Order, itemId: string) => {
    const newItems: CartItem[] = order.items.map((it) =>
      it.id === itemId ? { ...it, prepared: !it.prepared } : it
    );
    try {
      await updateDoc(doc(db, "orders", order.id), { items: newItems });
    } catch (e) {
      console.error(e);
      showError("作り完了の更新に失敗しました。");
    }
  };

  // 注文内の全商品を一括で「作り完了」にする
  const handleMarkAllPrepared = async (order: Order) => {
    const newItems: CartItem[] = order.items.map((it) => ({ ...it, prepared: true }));
    try {
      await updateDoc(doc(db, "orders", order.id), { items: newItems });
      showToast(`${order.ticketNumber ? `No. ${order.ticketNumber}` : "オーダー"} の製造を完了しました`);
    } catch (e) {
      console.error(e);
      showError("一括完了の更新に失敗しました。");
    }
  };

  const handleToggleSoldOut = async (id: string, value: boolean) => {
    if (togglingId) return;
    setTogglingId(id);
    try {
      await mutateMenu(menuKey, { type: "toggleSoldOut", id, value });
    } catch (e) {
      console.error(e);
      showError("品切れ設定の更新に失敗しました。");
    } finally {
      setTogglingId(null);
    }
  };

  const handleSetStock = async (id: string, value: number) => {
    if (togglingId) return;
    setTogglingId(id);
    try {
      await mutateMenu(menuKey, { type: "setStock", id, value: Math.max(0, value) });
    } catch (e) {
      console.error(e);
      showError("在庫数の更新に失敗しました。");
    } finally {
      setTogglingId(null);
    }
  };

  // カテゴリ別（ドリンク / フード / その他）の未製造タスク集計
  const categorySummary = useMemo(() => {
    const byCat: Record<string, Record<string, { total: number; hot: number; ice: number }>> = {};
    unmadeOrders.forEach((order) => {
      order.items?.forEach((item) => {
        if (item.prepared || item.served) return;
        const cat = item.category || "その他";
        const summary = (byCat[cat] ??= {});
        if (!summary[item.name]) summary[item.name] = { total: 0, hot: 0, ice: 0 };
        summary[item.name].total += item.quantity;
        if (item.temperature === "Hot") summary[item.name].hot += item.quantity;
        if (item.temperature === "Ice") summary[item.name].ice += item.quantity;
      });
    });
    return byCat;
  }, [unmadeOrders]);

  // 表示するカテゴリ一覧（設定のカテゴリ順 + 該当なしカテゴリも枠として表示するか判定）
  const orderedCategoryNames = useMemo(() => {
    const base = categories.map((c) => c.name);
    const extra = Object.keys(categorySummary).filter((name) => !base.includes(name));
    return [...base, ...extra];
  }, [categories, categorySummary]);

  const totalUnmadeItems = useMemo(
    () =>
      unmadeOrders.reduce(
        (sum, order) => sum + order.items.reduce((s, item) => s + (item.prepared || item.served ? 0 : item.quantity), 0),
        0
      ),
    [unmadeOrders]
  );

  const soldOutCount = useMemo(() => menuItems.filter((m) => m.soldOut).length, [menuItems]);

  if (isOrdersLoading) return <div className="text-center py-24 text-zinc-400 text-sm tracking-wide">オーダーを読み込み中…</div>;

  const urgencyStyles: Record<string, { border: string; badge: string }> = {
    normal: { border: "border-zinc-200", badge: "bg-zinc-100 text-zinc-600" },
    warn: { border: "border-amber-400 ring-1 ring-amber-200", badge: "bg-amber-100 text-amber-800" },
    danger: { border: "border-red-400 ring-1 ring-red-200", badge: "bg-red-100 text-red-700" },
  };

  return (
    <div className="space-y-5">
      {/* ヘッダーバー */}
      <div className="bg-white rounded-lg border border-zinc-200 px-4 py-3 flex flex-wrap gap-3 justify-between items-center">
        <div className="flex items-center gap-3">
          <span className="text-xs font-extrabold uppercase tracking-[0.14em] text-zinc-400">MAKING QUEUE</span>
          <span className="text-sm font-bold text-zinc-900 tnum">
            未製造 <span className="text-lg font-extrabold">{unmadeOrders.length}</span> 件（残り {totalUnmadeItems} 品）
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onToggleSound}
            className={`text-xs font-bold px-3 py-1.5 rounded-md border transition-colors ${
              soundOn ? "bg-zinc-900 text-white border-zinc-900" : "bg-white text-zinc-500 border-zinc-300 hover:bg-zinc-50"
            }`}
          >
            通知音 {soundOn ? "ON" : "OFF"}
          </button>
          <button
            onClick={() => setShowSoldOutPanel((v) => !v)}
            className={`text-xs font-bold px-3 py-1.5 rounded-md border transition-colors ${
              showSoldOutPanel ? "bg-zinc-900 text-white border-zinc-900" : "bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50"
            }`}
          >
            在庫・品切れ管理
            {soldOutCount > 0 && (
              <span className="ml-1.5 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold tnum">
                {soldOutCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 在庫・品切れ管理パネル */}
      {showSoldOutPanel && (
        <div className="bg-white rounded-lg border border-zinc-200 p-4">
          <div className="text-xs font-extrabold uppercase tracking-wider text-zinc-500 mb-3">在庫・品切れの即時切替</div>
          {menuItems.length === 0 ? (
            <p className="text-xs text-zinc-400 py-2">メニューがありません。</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {menuItems.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-center gap-2 px-3 py-2 rounded-md border ${
                    item.soldOut ? "bg-red-50/70 border-red-200" : "bg-white border-zinc-200"
                  }`}
                >
                  <button
                    onClick={() => handleToggleSoldOut(item.id, !item.soldOut)}
                    disabled={togglingId === item.id}
                    className="flex-1 flex justify-between items-center gap-2 text-left min-w-0"
                  >
                    <span className={`text-xs font-bold truncate ${item.soldOut ? "text-red-500 line-through" : "text-zinc-800"}`}>
                      {item.name}
                    </span>
                    <span className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded ${item.soldOut ? "bg-red-600 text-white" : "bg-emerald-50 text-emerald-700"}`}>
                      {item.soldOut ? "品切" : "販売中"}
                    </span>
                  </button>
                  {item.stock != null && (
                    <div className="flex items-center gap-1 shrink-0 pl-2 border-l border-zinc-200">
                      <button
                        onClick={() => handleSetStock(item.id, item.stock! - 1)}
                        disabled={togglingId === item.id || item.stock === 0}
                        className="w-6 h-6 rounded border border-zinc-200 text-zinc-600 font-bold hover:bg-zinc-100 disabled:opacity-30"
                      >
                        −
                      </button>
                      <span className={`w-7 text-center text-xs font-extrabold tnum ${item.stock === 0 ? "text-red-600" : "text-zinc-900"}`}>
                        {item.stock}
                      </span>
                      <button
                        onClick={() => handleSetStock(item.id, item.stock! + 1)}
                        disabled={togglingId === item.id}
                        className="w-6 h-6 rounded border border-zinc-200 text-zinc-600 font-bold hover:bg-zinc-100 disabled:opacity-30"
                      >
                        +
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* カテゴリ別 製造タスク一覧（ドリンク / フード / その他 を明確に分けて表示） */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {orderedCategoryNames.map((catName) => {
          const summary = categorySummary[catName] || {};
          const entries = Object.entries(summary);
          const catTotal = entries.reduce((sum, [, d]) => sum + d.total, 0);

          return (
            <div key={catName} className="bg-white rounded-lg border border-zinc-200 p-4 flex flex-col">
              <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-zinc-100">
                <span className="text-xs font-extrabold tracking-wider text-zinc-800">{catName}</span>
                <span className={`text-xs font-extrabold px-2 py-0.5 rounded tnum ${catTotal > 0 ? "bg-zinc-900 text-white" : "bg-zinc-100 text-zinc-400"}`}>
                  計 {catTotal} 品
                </span>
              </div>

              {entries.length === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-300 font-medium">製造待ちなし</div>
              ) : (
                <div className="space-y-2">
                  {entries.map(([name, data]) => (
                    <div key={name} className="flex items-center justify-between gap-2 bg-zinc-50 px-3 py-2 rounded-md border border-zinc-200/80">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-zinc-900 truncate">{name}</div>
                        {(data.hot > 0 || data.ice > 0) && (
                          <div className="flex gap-1.5 mt-1">
                            {data.hot > 0 && (
                              <span className="text-[10px] font-extrabold px-1.5 py-0.2 bg-amber-100 text-amber-800 rounded tnum">
                                HOT {data.hot}
                              </span>
                            )}
                            {data.ice > 0 && (
                              <span className="text-[10px] font-extrabold px-1.5 py-0.2 bg-sky-100 text-sky-800 rounded tnum">
                                ICE {data.ice}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <span className={`text-base font-extrabold px-2.5 py-0.5 rounded tnum shrink-0 ${data.total >= 2 ? "bg-amber-600 text-white" : "bg-white border border-zinc-300 text-zinc-900"}`}>
                        ×{data.total}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* オーダー別 製造カード */}
      {unmadeOrders.length === 0 ? (
        <div className="text-center py-20 bg-white rounded-lg border border-zinc-200 text-zinc-400 text-sm font-medium">
          現在、製造待ちのオーダーはありません
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {unmadeOrders.map((order) => {
            const elapsedSec = order.createdAt ? (now - order.createdAt.seconds * 1000) / 1000 : 0;
            const urgency = order.createdAt ? elapsedUrgency(elapsedSec) : "normal";
            const u = urgencyStyles[urgency];
            const preparedCount = order.items.filter((it) => it.prepared || it.served).length;

            return (
              <div key={order.id} className={`bg-white p-4 rounded-lg border flex flex-col justify-between ${u.border}`}>
                <div>
                  <div className="flex justify-between items-start mb-3 pb-2.5 border-b border-zinc-100">
                    <div>
                      {order.createdAt && (
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded tnum ${u.badge}`}>
                          {formatElapsed(elapsedSec)}経過
                        </span>
                      )}
                      <div className="text-[11px] font-bold text-zinc-400 mt-1.5 tnum">
                        作り完了 {preparedCount} / {order.items.length}
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-[9px] font-extrabold uppercase tracking-widest text-zinc-400">TICKET</div>
                      <div className="text-2xl font-extrabold text-zinc-900 tnum leading-none mt-0.5">
                        {order.ticketNumber ? `No.${order.ticketNumber}` : `#${order.orderNumber}`}
                      </div>
                    </div>
                  </div>

                  {/* 商品ごとの「作り完了」ボタン（複数個数は赤/アンバーで大きく強調） */}
                  <div className="space-y-2">
                    {order.items.map((item) => {
                      const isDone = Boolean(item.prepared || item.served);
                      const isMulti = item.quantity >= 2;

                      return (
                        <button
                          key={item.id}
                          onClick={() => handleTogglePrepared(order, item.id)}
                          className={`w-full flex items-center justify-between gap-2 p-2.5 rounded-md border text-left transition-all active:scale-[0.99] ${
                            isDone
                              ? "bg-zinc-50 border-zinc-200 opacity-60"
                              : isMulti
                              ? "bg-amber-50/60 border-amber-400"
                              : "bg-white border-zinc-300 hover:border-zinc-900"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 mb-0.5">
                              <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-zinc-100 text-zinc-500">
                                {item.category}
                              </span>
                              {item.temperature && (
                                <span className={`text-[9px] px-1.5 py-0.2 rounded font-extrabold ${item.temperature === "Hot" ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"}`}>
                                  {item.temperature === "Hot" ? "HOT" : "ICE"}
                                </span>
                              )}
                            </div>
                            <div className={`text-sm font-bold leading-snug ${isDone ? "text-zinc-400 line-through" : "text-zinc-900"}`}>
                              {item.name}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {/* 複数個数のとき分かりやすく強調 */}
                            <span
                              className={`font-extrabold tnum rounded px-2 py-1 ${
                                isMulti && !isDone
                                  ? "bg-red-600 text-white text-base ring-2 ring-red-200"
                                  : "text-zinc-700 text-sm bg-zinc-100"
                              }`}
                            >
                              ×{item.quantity}
                            </span>

                            <span
                              className={`text-xs font-extrabold px-2.5 py-1.5 rounded ${
                                isDone
                                  ? "bg-zinc-200 text-zinc-600"
                                  : "bg-zinc-900 text-white"
                              }`}
                            >
                              {isDone ? "作り完了済" : "作り完了"}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  onClick={() => handleMarkAllPrepared(order)}
                  className="w-full mt-4 py-2.5 bg-zinc-100 hover:bg-zinc-900 hover:text-white text-zinc-800 text-xs font-extrabold tracking-wider rounded-md border border-zinc-300 transition-colors"
                >
                  この注文をすべて作り完了にする
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}