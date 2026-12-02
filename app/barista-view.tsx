"use client";

import { useState, useMemo, useEffect } from "react";
import { MenuItem, Order, CatDef } from "../lib/types";
import { formatElapsed } from "../lib/utils";

// 1バッチあたりの抽出杯数（2杯取りサーバー運用）
const CUPS_PER_BATCH = 2;

// 飲み比べセットの構成豆（必要に応じてメニュー名に合わせて調整可能）
// ※セット名に「飲み比べ」が含まれる場合、現在の販売中ドリップ豆へ均等割り、または指定豆へ展開します
interface BeanBatchTask {
  beanName: string;
  totalCups: number;          // 必要な総杯数（単品1杯 + 飲み比べ内訳）
  singleCups: number;         // 単品注文の杯数
  flightCups: number;         // 飲み比べセット由来の杯数
  recommendedBatches: number; // 推奨抽出回数（1回2杯換算）
  oldestOrderMs: number;      // 最も長く待っている注文の経過ミリ秒
  oldestTicket: string | null;// 最古注文の整理番号
  orderCount: number;         // 該当する未提供伝票数
  isUrgent: boolean;          // 長時間待機アラート対象か
}

// アレンジドリンク（エスプレッソ・ミルク・ソーダ系などバッチ抽出対象外）の判定
function isArrangedDrink(name: string, category: string): boolean {
  if (category !== "ドリンク") return true;
  const arrangedKeywords = ["カフェオレ", "ラテ", "ソーダ", "トニック", "セット"];
  // 「飲み比べセット」はドリップ側で展開するため除外、「Cooffambersセット」等はアレンジ/その他扱い
  if (name.includes("飲み比べ")) return false;
  return arrangedKeywords.some((kw) => name.includes(kw));
}

export default function BaristaView({
  orders,
  isOrdersLoading,
  menuItems,
  soundOn,
  onToggleSound,
}: {
  orders: Order[];
  isOrdersLoading: boolean;
  menuItems: MenuItem[];
  categories?: CatDef[];
  menuKey?: string;
  soundOn: boolean;
  onToggleSound: () => void;
}) {
  // 長時間待機のしきい値（分）：現場の混雑度に応じてワンタップ切替可能
  const [urgentMinutes, setUrgentMinutes] = useState<number>(5);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  // 現在メニューにあるドリップ豆一覧（飲み比べセット展開時のフォールバック用）
  const activeDripBeans = useMemo(() => {
    return menuItems
      .filter((m) => !isArrangedDrink(m.name, m.category) && !m.name.includes("飲み比べ"))
      .map((m) => m.name);
  }, [menuItems]);

  // 未提供（pending）の注文から、豆ごとのバッチ抽出タスク＆アレンジドリンク待機状況を集計
  const { dripTasks, arrangedQueue, totalPendingCups, totalPendingBatches } = useMemo(() => {
    const beanMap = new Map<
      string,
      {
        singleCups: number;
        flightCups: number;
        oldestCreatedAt: number;
        oldestTicket: string | null;
        orderIds: Set<string>;
      }
    >();

    const arrangedList: {
      orderId: string;
      ticketNumber: string | null;
      orderNumber: number;
      name: string;
      temperature?: string;
      quantity: number;
      elapsedMs: number;
    }[] = [];

    const addBeanDemand = (
      beanName: string,
      cups: number,
      isFlight: boolean,
      createdAtMs: number,
      ticket: string | null,
      orderId: string
    ) => {
      const current = beanMap.get(beanName) ?? {
        singleCups: 0,
        flightCups: 0,
        oldestCreatedAt: createdAtMs,
        oldestTicket: ticket,
        orderIds: new Set<string>(),
      };

      if (isFlight) {
        current.flightCups += cups;
      } else {
        current.singleCups += cups;
      }

      if (createdAtMs < current.oldestCreatedAt) {
        current.oldestCreatedAt = createdAtMs;
        current.oldestTicket = ticket;
      }
      current.orderIds.add(orderId);
      beanMap.set(beanName, current);
    };

    orders.forEach((order) => {
      if (order.status !== "pending") return;
      const createdAtMs =
        order.createdAt && typeof (order.createdAt as { toMillis?: () => number }).toMillis === "function"
          ? (order.createdAt as { toMillis: () => number }).toMillis()
          : now;

      (order.items || []).forEach((item) => {
        // 提供側で「渡済（served）」になった瞬間、ヘッドバリスタ画面から自動消滅
        if (item.served) return;

        if (item.name.includes("飲み比べ")) {
          // 3種飲み比べセット：対象ドリップ豆3種に各0.5杯分（1セット=計1.5杯分）として展開
          // ※1杯ずつ必要な場合は 0.5 を 1 に変更してください
          const flightBeans = activeDripBeans.slice(0, 3);
          const targets = flightBeans.length > 0 ? flightBeans : ["飲み比べ用ドリップ"];
          targets.forEach((bName) => {
            addBeanDemand(bName, item.quantity * 0.5, true, createdAtMs, order.ticketNumber ?? null, order.id);
          });
        } else if (!isArrangedDrink(item.name, item.category)) {
          // 通常のハンドドリップ（HOT / ICE 問わず豆単位で合算）
          addBeanDemand(item.name, item.quantity, false, createdAtMs, order.ticketNumber ?? null, order.id);
        } else {
          // アレンジドリンク・セット品（別レーン確認用）
          arrangedList.push({
            orderId: order.id,
            ticketNumber: order.ticketNumber ?? null,
            orderNumber: order.orderNumber,
            name: item.name,
            temperature: item.temperature,
            quantity: item.quantity,
            elapsedMs: Math.max(0, now - createdAtMs),
          });
        }
      });
    });

    const urgentThresholdMs = urgentMinutes * 60 * 1000;

    const tasks: BeanBatchTask[] = Array.from(beanMap.entries()).map(([beanName, info]) => {
      const rawTotal = info.singleCups + info.flightCups;
      const totalCups = Math.ceil(rawTotal * 10) / 10; // 小数第1位まで丸め
      const recommendedBatches = Math.max(1, Math.ceil(totalCups / CUPS_PER_BATCH));
      const oldestOrderMs = Math.max(0, now - info.oldestCreatedAt);

      return {
        beanName,
        totalCups,
        singleCups: info.singleCups,
        flightCups: info.flightCups,
        recommendedBatches,
        oldestOrderMs,
        oldestTicket: info.oldestTicket,
        orderCount: info.orderIds.size,
        isUrgent: oldestOrderMs >= urgentThresholdMs,
      };
    });

    // ソート順：
    // 1. 長時間待機アラート（isUrgent）が最優先で割り込み
    // 2. 推奨抽出回数（バッチ効率が高い＝杯数が多い豆）が多い順
    // 3. 最古注文の待機時間が長い順
    tasks.sort((a, b) => {
      if (a.isUrgent !== b.isUrgent) return a.isUrgent ? -1 : 1;
      if (a.isUrgent && b.isUrgent) return b.oldestOrderMs - a.oldestOrderMs;
      if (b.recommendedBatches !== a.recommendedBatches) return b.recommendedBatches - a.recommendedBatches;
      if (b.totalCups !== a.totalCups) return b.totalCups - a.totalCups;
      return b.oldestOrderMs - a.oldestOrderMs;
    });

    arrangedList.sort((a, b) => b.elapsedMs - a.elapsedMs);

    const cupsSum = tasks.reduce((s, t) => s + t.totalCups, 0);
    const batchesSum = tasks.reduce((s, t) => s + t.recommendedBatches, 0);

    return {
      dripTasks: tasks,
      arrangedQueue: arrangedList,
      totalPendingCups: cupsSum,
      totalPendingBatches: batchesSum,
    };
  }, [orders, activeDripBeans, urgentMinutes, now]);

  if (isOrdersLoading) {
    return <div className="text-center py-24 text-zinc-400 text-sm tracking-wide">オーダーを読み込み中…</div>;
  }

  return (
    <div className="space-y-5 select-none">
      {/* 司令塔ヘッダー（ハンズフリー閲覧用ステータスバー） */}
      <div className="bg-zinc-900 text-white rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-6">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-400">HEAD BARISTA BOARD</div>
            <div className="text-lg font-extrabold tracking-tight mt-0.5 flex items-center gap-2">
              <span>ドリップ抽出 優先指示ボード</span>
              <span className="text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                提供側タップで自動消滅
              </span>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-5 pl-5 border-l border-zinc-700">
            <div>
              <div className="text-[10px] text-zinc-400 font-bold">未提供ドリップ</div>
              <div className="text-2xl font-black tnum text-amber-400">
                {totalPendingCups}
                <span className="text-xs font-bold text-zinc-300 ml-1">杯分</span>
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-400 font-bold">総推奨バッチ</div>
              <div className="text-2xl font-black tnum text-white">
                {totalPendingBatches}
                <span className="text-xs font-bold text-zinc-300 ml-1">回抽出</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* 長時間アラート基準時間 */}
          <div className="flex items-center gap-1.5 bg-zinc-800 px-3 py-1.5 rounded-lg border border-zinc-700">
            <span className="text-[11px] font-bold text-zinc-400">最優先アラート基準:</span>
            {[3, 5, 8].map((min) => (
              <button
                key={min}
                onClick={() => setUrgentMinutes(min)}
                className={`px-2 py-0.5 rounded text-xs font-extrabold tnum transition-colors ${
                  urgentMinutes === min ? "bg-red-600 text-white" : "text-zinc-400 hover:text-white"
                }`}
              >
                {min}分
              </button>
            ))}
          </div>

          <button
            onClick={onToggleSound}
            className={`px-3 py-2 rounded-lg text-xs font-bold border transition-colors ${
              soundOn
                ? "bg-zinc-800 text-amber-400 border-amber-500/40"
                : "bg-zinc-800 text-zinc-500 border-zinc-700"
            }`}
          >
            {soundOn ? "🔔 通知音 ON" : "🔕 通知音 OFF"}
          </button>
        </div>
      </div>

      {/* メイン：優先順位ランキングカード（左上「優先 1位」から順にスタッフへ声出し割り振り） */}
      {dripTasks.length === 0 ? (
        <div className="bg-white rounded-xl border border-zinc-200 py-20 text-center">
          <div className="text-lg font-extrabold text-zinc-700">現在、待機中のドリップ注文はありません</div>
          <p className="text-xs text-zinc-400 mt-1.5">レジで注文が入ると、優先順位と推奨抽出回数が自動計算されます</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {dripTasks.map((task, index) => {
            const rank = index + 1;
            const isTop = rank === 1 && !task.isUrgent;

            return (
              <div
                key={task.beanName}
                className={`relative rounded-2xl p-5 flex flex-col justify-between transition-all ${
                  task.isUrgent
                    ? "bg-red-50/90 border-4 border-red-600 shadow-lg ring-4 ring-red-600/15"
                    : isTop
                    ? "bg-white border-2 border-zinc-900 shadow-md"
                    : "bg-white border border-zinc-200 shadow-sm"
                }`}
              >
                {/* カード上部：順位バッジ ＆ 長時間待機アラート */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    {task.isUrgent ? (
                      <span className="inline-flex items-center gap-1.5 bg-red-600 text-white text-xs font-black px-3 py-1 rounded-full tracking-wider animate-pulse">
                        🚨 最優先（長時間待機）
                      </span>
                    ) : (
                      <span
                        className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-black tracking-wider ${
                          rank === 1
                            ? "bg-zinc-900 text-amber-400"
                            : rank === 2
                            ? "bg-zinc-800 text-white"
                            : "bg-zinc-100 text-zinc-600"
                        }`}
                      >
                        優先 {rank}位
                      </span>
                    )}

                    <div className="text-right">
                      <span
                        className={`text-xs font-extrabold tnum px-2 py-0.5 rounded ${
                          task.isUrgent ? "bg-red-100 text-red-700" : "bg-zinc-100 text-zinc-500"
                        }`}
                      >
                        最大待機 {formatElapsed(Math.floor(task.oldestOrderMs / 1000))}
                        {task.oldestTicket ? ` (No.${task.oldestTicket})` : ""}
                      </span>
                    </div>
                  </div>

                  {/* 豆名 */}
                  <h2
                    className={`text-xl font-black leading-snug mb-4 ${
                      task.isUrgent ? "text-red-950" : "text-zinc-900"
                    }`}
                  >
                    {task.beanName}
                  </h2>
                </div>

                {/* カード下部：指示出し用の核心数値（必要杯数 ／ 推奨抽出回数） */}
                <div
                  className={`rounded-xl p-4 grid grid-cols-2 divide-x ${
                    task.isUrgent
                      ? "bg-white border border-red-200 divide-red-100"
                      : "bg-zinc-50 border border-zinc-200/80 divide-zinc-200"
                  }`}
                >
                  <div className="pr-3">
                    <div className="text-[11px] font-bold text-zinc-400">必要杯数</div>
                    <div className="flex items-baseline gap-1 mt-0.5">
                      <span
                        className={`text-3xl font-black tnum ${
                          task.isUrgent ? "text-red-600" : "text-zinc-900"
                        }`}
                      >
                        {task.totalCups}
                      </span>
                      <span className="text-sm font-bold text-zinc-500">杯分</span>
                    </div>
                    {task.flightCups > 0 && (
                      <div className="text-[10px] font-bold text-amber-700 mt-1">
                        単品 {task.singleCups} ＋ 飲比 {task.flightCups}
                      </div>
                    )}
                  </div>

                  <div className="pl-4">
                    <div className="text-[11px] font-bold text-zinc-400">推奨抽出（2杯/回）</div>
                    <div className="flex items-baseline gap-1 mt-0.5">
                      <span
                        className={`text-3xl font-black tnum ${
                          task.isUrgent ? "text-red-600" : "text-amber-600"
                        }`}
                      >
                        {task.recommendedBatches}
                      </span>
                      <span className="text-sm font-bold text-zinc-600">回抽出</span>
                    </div>
                    <div className="text-[10px] font-semibold text-zinc-400 mt-1">
                      伝票 {task.orderCount}件分
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 下部サブエリア：アレンジドリンク（カフェオレ・ソーダ系）の待機状況 */}
      {arrangedQueue.length > 0 && (
        <div className="bg-white rounded-xl border border-zinc-200 p-4">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-extrabold uppercase tracking-wider text-zinc-500">
              アレンジドリンク・セット待機中（{arrangedQueue.reduce((s, a) => s + a.quantity, 0)}品）
            </span>
            <span className="text-[11px] text-zinc-400">※提供画面で「渡済」になると消えます</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {arrangedQueue.map((item, idx) => (
              <div
                key={`${item.orderId}-${idx}`}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-50 border border-zinc-200 text-xs"
              >
                {item.ticketNumber && (
                  <span className="font-black text-zinc-900 tnum">No.{item.ticketNumber}</span>
                )}
                {item.temperature && (
                  <span
                    className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded ${
                      item.temperature === "Hot" ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"
                    }`}
                  >
                    {item.temperature === "Hot" ? "HOT" : "ICE"}
                  </span>
                )}
                <span className="font-bold text-zinc-800">{item.name}</span>
                <span className="font-black text-zinc-900 tnum">×{item.quantity}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}