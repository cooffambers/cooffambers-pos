"use client";

import { useState, useMemo, useEffect } from "react";
import { doc, updateDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../lib/firebase";
import { Order, CartItem } from "../lib/types";
import { formatElapsed, elapsedUrgency } from "../lib/utils";
import { useToast } from "../lib/toast";

// ==========================================
// 提供画面（ServeView - お渡し専用）
// 現場改善：
// - レジ画面からバリスタ画面へ移動して遡る手間を解消するためのお渡し専用ビュー
// - 「作り完了（prepared）」になった商品が緑色で強調表示される
// - 「お渡し完了」ボタンでお客さんへの受け渡しを確定
// ==========================================
export default function ServeView({
  orders,
  isOrdersLoading,
}: {
  orders: Order[];
  isOrdersLoading: boolean;
}) {
  const { showError, showUndo } = useToast();
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const pendingOrders = useMemo(() => orders.filter((o) => o.status === "pending"), [orders]);

  // 全品「作り完了」になっていて、あとはお客さんに渡すだけの注文を優先表示
  const sortedPendingOrders = useMemo(() => {
    return [...pendingOrders].sort((a, b) => {
      const aReady = a.items.every((it) => it.prepared || it.served) ? 0 : 1;
      const bReady = b.items.every((it) => it.prepared || it.served) ? 0 : 1;
      if (aReady !== bReady) return aReady - bReady;
      return (a.createdAt?.seconds ?? 0) - (b.createdAt?.seconds ?? 0);
    });
  }, [pendingOrders]);

  const completedOrders = useMemo(() => {
    const ts = (o: Order) => (o.completedAt ? o.completedAt.seconds : o.createdAt ? o.createdAt.seconds : 0);
    return orders.filter((o) => o.status === "completed").sort((a, b) => ts(b) - ts(a));
  }, [orders]);

  // 個別商品の「お渡し済み」チェック
  const handleToggleItemServed = async (order: Order, itemId: string) => {
    const newItems: CartItem[] = order.items.map((it) =>
      it.id === itemId ? { ...it, served: !it.served } : it
    );
    try {
      await updateDoc(doc(db, "orders", order.id), { items: newItems });
    } catch (e) {
      console.error(e);
      showError("お渡しチェックの更新に失敗しました。");
    }
  };

  // 注文全体の「お渡し完了」確定
  const handleServeComplete = async (order: Order) => {
    if (completingId) return;
    setCompletingId(order.id);
    try {
      const servedItems = order.items.map((it) => ({ ...it, served: true }));
      await updateDoc(doc(db, "orders", order.id), {
        items: servedItems,
        status: "completed",
        completedAt: serverTimestamp(),
      });
      const label = order.ticketNumber ? `整理番号 ${order.ticketNumber}` : `#${order.orderNumber}`;
      showUndo(`${label} のお渡しを完了しました`, () => {
        updateDoc(doc(db, "orders", order.id), { status: "pending", completedAt: null }).catch((e) => {
          console.error(e);
          showError("元に戻せませんでした。");
        });
      });
    } catch (e) {
      console.error(e);
      showError("お渡し完了の更新に失敗しました。");
    } finally {
      setCompletingId(null);
    }
  };

  const handleRevert = async (id: string) => {
    try {
      await updateDoc(doc(db, "orders", id), { status: "pending", completedAt: null });
    } catch (e) {
      console.error(e);
      showError("取消に失敗しました。");
    }
  };

  if (isOrdersLoading) return <div className="text-center py-24 text-zinc-400 text-sm tracking-wide">お渡しリストを読み込み中…</div>;

  const readyOrderCount = pendingOrders.filter((o) => o.items.every((it) => it.prepared || it.served)).length;

  return (
    <div className="space-y-5">
      {/* ヘッダーバー */}
      <div className="bg-white rounded-lg border border-zinc-200 px-4 py-3 flex flex-wrap gap-3 justify-between items-center">
        <div className="flex items-center gap-4">
          <div>
            <span className="text-xs font-extrabold uppercase tracking-[0.14em] text-zinc-400 mr-2">SERVING COUNTER</span>
            <span className="text-sm font-bold text-zinc-900 tnum">
              お渡し待ち <span className="text-lg font-extrabold">{pendingOrders.length}</span> 件
            </span>
          </div>
          {readyOrderCount > 0 && (
            <span className="text-xs font-extrabold px-2.5 py-1 rounded bg-emerald-600 text-white tnum">
              全品作り完了：{readyOrderCount} 件（呼出可能）
            </span>
          )}
        </div>
      </div>

      {sortedPendingOrders.length === 0 ? (
        <div className="text-center py-20 bg-white rounded-lg border border-zinc-200 text-zinc-400 text-sm font-medium">
          お渡し待ちの注文はありません
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sortedPendingOrders.map((order) => {
            const elapsedSec = order.createdAt ? (now - order.createdAt.seconds * 1000) / 1000 : 0;
            const urgency = order.createdAt ? elapsedUrgency(elapsedSec) : "normal";
            const allPrepared = order.items.every((it) => it.prepared || it.served);
            const preparedCount = order.items.filter((it) => it.prepared || it.served).length;

            return (
              <div
                key={order.id}
                className={`bg-white p-4 rounded-lg border flex flex-col justify-between transition-all ${
                  allPrepared
                    ? "border-emerald-500 ring-2 ring-emerald-500/20"
                    : urgency === "danger"
                    ? "border-red-300"
                    : "border-zinc-200"
                }`}
              >
                <div>
                  <div className="flex justify-between items-start mb-3 pb-2.5 border-b border-zinc-100">
                    <div className="space-y-1">
                      {allPrepared ? (
                        <span className="inline-block text-[11px] font-extrabold px-2 py-0.5 rounded bg-emerald-600 text-white">
                          全品作り完了・お渡し可
                        </span>
                      ) : (
                        <span className="inline-block text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800 tnum">
                          製造中 ({preparedCount}/{order.items.length})
                        </span>
                      )}
                      {order.createdAt && (
                        <div className="text-[11px] font-semibold text-zinc-400 tnum">
                          受付から {formatElapsed(elapsedSec)}
                        </div>
                      )}
                    </div>

                    <div className="text-right">
                      <div className="text-[9px] font-extrabold uppercase tracking-widest text-zinc-400">TICKET</div>
                      <div className="text-3xl font-extrabold text-zinc-900 tnum leading-none mt-0.5">
                        {order.ticketNumber ? `No.${order.ticketNumber}` : `#${order.orderNumber}`}
                      </div>
                    </div>
                  </div>

                  {/* 商品リスト（作り完了状態がひと目で分かり、個別のお渡しチェックも可能） */}
                  <div className="space-y-2">
                    {order.items.map((item) => {
                      const isReady = Boolean(item.prepared || item.served);
                      const isMulti = item.quantity >= 2;

                      return (
                        <button
                          key={item.id}
                          onClick={() => handleToggleItemServed(order, item.id)}
                          className={`w-full flex items-center justify-between gap-2 p-2.5 rounded-md border text-left transition-all ${
                            item.served
                              ? "bg-zinc-100 border-zinc-200 opacity-50"
                              : isReady
                              ? "bg-emerald-50/70 border-emerald-300"
                              : "bg-white border-zinc-200"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 mb-0.5">
                              {isReady ? (
                                <span className="text-[9px] font-extrabold px-1.5 py-0.2 rounded bg-emerald-600 text-white">
                                  作り完了
                                </span>
                              ) : (
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-zinc-200 text-zinc-600">
                                  製造中
                                </span>
                              )}
                              {item.temperature && (
                                <span className={`text-[9px] px-1.5 py-0.2 rounded font-extrabold ${item.temperature === "Hot" ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"}`}>
                                  {item.temperature === "Hot" ? "HOT" : "ICE"}
                                </span>
                              )}
                            </div>
                            <div className={`text-sm font-bold truncate ${item.served ? "line-through text-zinc-400" : "text-zinc-900"}`}>
                              {item.name}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`font-extrabold tnum rounded px-2 py-0.5 ${isMulti ? "bg-zinc-900 text-white text-sm" : "text-zinc-600 text-xs bg-zinc-100"}`}>
                              ×{item.quantity}
                            </span>
                            <span className={`text-[11px] font-bold px-2 py-1 rounded border ${item.served ? "bg-zinc-800 text-white border-zinc-800" : "bg-white text-zinc-500 border-zinc-300"}`}>
                              {item.served ? "渡済" : "未渡"}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  onClick={() => handleServeComplete(order)}
                  disabled={completingId === order.id}
                  className={`w-full mt-4 py-3 text-sm font-extrabold tracking-wide rounded-md transition-all active:scale-[0.99] ${
                    allPrepared
                      ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
                      : "bg-zinc-900 hover:bg-zinc-800 text-white"
                  }`}
                >
                  {completingId === order.id ? "処理中…" : "お渡し完了"}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* お渡し完了履歴（折りたたみ） */}
      <div className="bg-white rounded-lg border border-zinc-200 overflow-hidden">
        <button
          onClick={() => setShowCompleted((v) => !v)}
          className="w-full flex justify-between items-center px-4 py-3 hover:bg-zinc-50 text-left"
        >
          <span className="text-xs font-extrabold uppercase tracking-wider text-zinc-500">
            お渡し完了済みの注文（{completedOrders.length}件）
          </span>
          <span className="text-xs font-bold text-zinc-400">{showCompleted ? "閉じる ▲" : "表示する ▼"}</span>
        </button>

        {showCompleted && (
          <div className="border-t border-zinc-200 p-4 space-y-2">
            {completedOrders.length === 0 ? (
              <p className="text-xs text-zinc-400 text-center py-4">まだ完了した注文はありません。</p>
            ) : (
              completedOrders.map((order) => (
                <div key={order.id} className="flex items-center justify-between gap-3 px-3 py-2 rounded border border-zinc-100 bg-zinc-50">
                  <div className="min-w-0">
                    <span className="text-xs font-extrabold text-zinc-800 mr-2 tnum">
                      {order.ticketNumber ? `No.${order.ticketNumber}` : `#${order.orderNumber}`}
                    </span>
                    <span className="text-xs text-zinc-500">
                      {order.items.map((i) => `${i.name}${i.temperature ? `(${i.temperature})` : ""}×${i.quantity}`).join("、")}
                    </span>
                  </div>
                  <button
                    onClick={() => handleRevert(order.id)}
                    className="shrink-0 text-xs font-bold text-zinc-500 hover:text-red-600 border border-zinc-300 bg-white px-2.5 py-1 rounded"
                  >
                    お渡し待ちに戻す
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}