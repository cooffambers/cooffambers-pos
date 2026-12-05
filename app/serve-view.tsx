"use client";

import { useState, useMemo, useEffect } from "react";
import { doc, updateDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../lib/firebase";
import { Order, CartItem } from "../lib/types";
import { formatElapsed, elapsedUrgency } from "../lib/utils";
import { useToast } from "../lib/toast";

// ==========================================
// 提供画面（ServeView - お渡し専用）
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

  // 全品「作り完了」になっている注文を上に優先表示
  const sortedPendingOrders = useMemo(() => {
    return [...pendingOrders].sort((a, b) => {
      const aReady = a.items.every((it) => it.prepared || it.served) ? 0 : 1;
      const bReady = b.items.every((it) => it.prepared || it.served) ? 0 : 1;
      if (aReady !== bReady) return aReady - bReady;
      const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return aSec - bSec;
    });
  }, [pendingOrders]);

  const completedOrders = useMemo(() => {
    const ts = (o: Order) => (o.completedAt ? o.completedAt.seconds : o.createdAt ? o.createdAt.seconds : 0);
    return orders.filter((o) => o.status === "completed").sort((a, b) => ts(b) - ts(a));
  }, [orders]);

  // 個別商品の「渡済（served）」チェック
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

  // 全メニューに「渡済」チェックが入った後のみ押せる「お渡し完了」確定
  const handleServeComplete = async (order: Order) => {
    const allServed = order.items.every((it) => it.served);
    if (completingId || !allServed) return;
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
            <span className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400 mr-2">SERVING COUNTER</span>
            <span className="text-sm font-semibold text-zinc-900 tnum">
              お渡し待ち <span className="text-lg font-bold">{pendingOrders.length}</span> 件
            </span>
          </div>
          {readyOrderCount > 0 && (
            <span className="text-xs font-bold px-2.5 py-1 rounded bg-emerald-600 text-white tnum">
              全品作り完了：{readyOrderCount} 件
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
            const servedCount = order.items.filter((it) => it.served).length;
            const remainingToServe = order.items.length - servedCount;
            const allServed = remainingToServe === 0;

            return (
              <div
                key={order.id}
                className={`bg-white p-4 rounded-lg border flex flex-col justify-between transition-all ${
                  allPrepared
                    ? "border-emerald-600 ring-2 ring-emerald-600/15"
                    : urgency === "danger"
                    ? "border-red-300"
                    : "border-zinc-200"
                }`}
              >
                <div>
                  <div className="flex justify-between items-start mb-3 pb-2.5 border-b border-zinc-100">
                    <div className="space-y-1">
                      {allPrepared ? (
                        <span className="inline-block text-[11px] font-bold px-2 py-0.5 rounded bg-emerald-600 text-white">
                          全品作り完了・お渡し可
                        </span>
                      ) : (
                        <span className="inline-block text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800 tnum">
                          製造中 ({preparedCount}/{order.items.length})
                        </span>
                      )}
                      {order.createdAt && (
                        <div className="text-[11px] font-medium text-zinc-400 tnum">
                          受付から {formatElapsed(elapsedSec)} ・ 渡済 {servedCount}/{order.items.length}
                        </div>
                      )}
                    </div>

                    <div className="text-right">
                      <div className="text-[9px] font-bold uppercase tracking-widest text-zinc-400">TICKET</div>
                      <div className="text-3xl font-bold text-zinc-900 tnum leading-none mt-0.5">
                        {order.ticketNumber ? `No.${order.ticketNumber}` : `#${order.orderNumber}`}
                      </div>
                    </div>
                  </div>

                  {/* 各メニューのお渡しチェックリスト */}
                  <div className="space-y-2">
                    {order.items.map((item) => {
                      const isReady = Boolean(item.prepared || item.served);
                      const isMulti = item.quantity >= 2;

                      return (
                        <button
                          key={item.id}
                          onClick={() => handleToggleItemServed(order, item.id)}
                          className={`w-full flex items-center justify-between gap-2.5 p-2.5 rounded-md border text-left transition-all active:scale-[0.99] ${
                            item.served
                              ? "bg-zinc-50 border-zinc-200 text-zinc-400"
                              : isReady
                              ? "bg-emerald-50/70 border-emerald-400"
                              : "bg-white border-zinc-300 hover:border-zinc-900"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            {/* チェックボックス表示 */}
                            <span
                              className={`w-5 h-5 rounded flex items-center justify-center shrink-0 border transition-colors ${
                                item.served
                                  ? "bg-emerald-600 border-emerald-600 text-white"
                                  : "bg-white border-zinc-400 text-transparent"
                              }`}
                            >
                              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                                <path d="M3.5 8.5L6.5 11.5L12.5 4.5" />
                              </svg>
                            </span>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 mb-0.5">
                                {isReady ? (
                                  <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-600 text-white">
                                    作り完了
                                  </span>
                                ) : (
                                  <span className="text-[9px] font-semibold px-1.5 py-0.2 rounded bg-zinc-200 text-zinc-600">
                                    製造中
                                  </span>
                                )}
                                {item.temperature && (
                                  <span className={`text-[9px] px-1.5 py-0.2 rounded font-bold ${item.temperature === "Hot" ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"}`}>
                                    {item.temperature === "Hot" ? "HOT" : "ICE"}
                                  </span>
                                )}
                              </div>
                              <div className={`text-sm font-semibold truncate ${item.served ? "line-through text-zinc-400" : "text-zinc-900"}`}>
                                {item.name}
                              </div>
                            </div>
                          </div>

                          <span className={`font-bold tnum rounded px-2 py-0.5 shrink-0 ${isMulti && !item.served ? "bg-zinc-900 text-white text-sm" : "text-zinc-600 text-xs bg-zinc-100"}`}>
                            ×{item.quantity}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* すべてのメニューに「渡済」チェックが入るまで押せないお渡し完了ボタン */}
                <button
                  onClick={() => handleServeComplete(order)}
                  disabled={completingId === order.id || !allServed}
                  className={`w-full mt-4 py-3 text-xs font-bold tracking-wider rounded-md transition-all ${
                    allServed
                      ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm active:scale-[0.99]"
                      : "bg-zinc-100 text-zinc-400 border border-zinc-200 cursor-not-allowed"
                  }`}
                >
                  {completingId === order.id
                    ? "処理中…"
                    : allServed
                    ? "お渡し完了"
                    : `あと ${remainingToServe} 品チェックすると完了できます`}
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
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            お渡し完了済みの注文（{completedOrders.length}件）
          </span>
          <span className="text-xs font-semibold text-zinc-400">{showCompleted ? "閉じる ▲" : "表示する ▼"}</span>
        </button>

        {showCompleted && (
          <div className="border-t border-zinc-200 p-4 space-y-2">
            {completedOrders.length === 0 ? (
              <p className="text-xs text-zinc-400 text-center py-4">まだ完了した注文はありません。</p>
            ) : (
              completedOrders.map((order) => (
                <div key={order.id} className="flex items-center justify-between gap-3 px-3 py-2 rounded border border-zinc-100 bg-zinc-50">
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-zinc-800 mr-2 tnum">
                      {order.ticketNumber ? `No.${order.ticketNumber}` : `#${order.orderNumber}`}
                    </span>
                    <span className="text-xs text-zinc-500">
                      {order.items.map((i) => `${i.name}${i.temperature ? `(${i.temperature})` : ""}×${i.quantity}`).join("、")}
                    </span>
                  </div>
                  <button
                    onClick={() => handleRevert(order.id)}
                    className="shrink-0 text-xs font-semibold text-zinc-500 hover:text-red-600 border border-zinc-300 bg-white px-2.5 py-1 rounded"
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