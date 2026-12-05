"use client";

import { useState, useMemo, useEffect } from "react";
import { MenuItem, Order, CatDef, DEFAULT_CATEGORIES } from "../lib/types";
import { baseItemId, formatElapsed } from "../lib/utils";

const CUPS_PER_BATCH = 2;

type LaneMode = "batch" | "queue";

interface BeanBatchTask {
  beanId: string;
  beanName: string;
  totalCups: number;
  singleCups: number;
  setCups: number;
  recommendedBatches: number;
  oldestOrderMs: number;
  oldestTicket: string | null;
  orderCount: number;
  priorityScore: number;
  isUrgent: boolean;
}

interface QueueOrderItem {
  key: string;
  orderId: string;
  orderNumber: number;
  ticketNumber: string | null;
  itemName: string;
  temperature?: string;
  quantity: number;
  elapsedMs: number;
  isUrgent: boolean;
}

export default function BaristaView({
  orders,
  isOrdersLoading,
  menuItems,
  categories = DEFAULT_CATEGORIES,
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
  // 端末（iPad）ごとに選択したカテゴリタブを記憶
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  // カテゴリごとの表示モード（batch: 優先指示ボード / queue: 1杯ずつ注文順）
  const [laneModes, setLaneModes] = useState<Record<string, LaneMode>>({});
  // 長時間待機アラートのしきい値（分）
  const [urgentMinutes, setUrgentMinutes] = useState<number>(5);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const savedCat = localStorage.getItem("cooffambers-barista-category");
    if (savedCat) setSelectedCategory(savedCat);

    const savedModes = localStorage.getItem("cooffambers-barista-lane-modes");
    if (savedModes) {
      try {
        setLaneModes(JSON.parse(savedModes));
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  const activeCategory = categories.some((c) => c.name === selectedCategory)
    ? selectedCategory
    : categories[0]?.name ?? "ドリンク";

  const handleSelectCategory = (catName: string) => {
    setSelectedCategory(catName);
    localStorage.setItem("cooffambers-barista-category", catName);
  };

  // デフォルトの表示モード判定（「アレンジ」「フード」以外はバッチ指示モードを初期値に）
  const getLaneMode = (catName: string): LaneMode => {
    if (laneModes[catName]) return laneModes[catName];
    if (catName.includes("アレンジ") || catName.includes("フード") || catName.includes("その他")) {
      return "queue";
    }
    return "batch";
  };

  const toggleLaneMode = (catName: string) => {
    const current = getLaneMode(catName);
    const next: LaneMode = current === "batch" ? "queue" : "batch";
    const updated = { ...laneModes, [catName]: next };
    setLaneModes(updated);
    localStorage.setItem("cooffambers-barista-lane-modes", JSON.stringify(updated));
  };

  // MenuItem を ID / 名前で引けるマップ
  const menuById = useMemo(() => {
    const map = new Map<string, MenuItem>();
    menuItems.forEach((m) => map.set(m.id, m));
    return map;
  }, [menuItems]);

  const menuByName = useMemo(() => {
    const map = new Map<string, MenuItem>();
    menuItems.forEach((m) => map.set(m.name, m));
    return map;
  }, [menuItems]);

  // カテゴリ別の未提供バッジ集計（他タブの緊急・待機件数もひと目で分かるように）
  const categoryStats = useMemo(() => {
    const stats: Record<string, { pendingCount: number; hasUrgent: boolean }> = {};
    categories.forEach((c) => {
      stats[c.name] = { pendingCount: 0, hasUrgent: false };
    });
    const urgentThresholdMs = urgentMinutes * 60 * 1000;

    orders.forEach((order) => {
      if (order.status !== "pending") return;
      const createdAtMs =
        order.createdAt && typeof (order.createdAt as { toMillis?: () => number }).toMillis === "function"
          ? (order.createdAt as { toMillis: () => number }).toMillis()
          : now;
      const elapsedMs = Math.max(0, now - createdAtMs);
      const isUrgent = elapsedMs >= urgentThresholdMs;

      (order.items || []).forEach((item) => {
        if (item.served) return;
        const cat = item.category || categories[0]?.name || "ドリンク";
        if (!stats[cat]) stats[cat] = { pendingCount: 0, hasUrgent: false };
        stats[cat].pendingCount += item.quantity;
        if (isUrgent) stats[cat].hasUrgent = true;
      });
    });

    return stats;
  }, [orders, categories, urgentMinutes, now]);

  // 選択中カテゴリのバッチ指示データ＆キューデータ算出
  const { batchTasks, queueItems, totalCupsInTab, totalBatchesInTab } = useMemo(() => {
    const urgentThresholdMs = urgentMinutes * 60 * 1000;

    const beanMap = new Map<
      string,
      {
        beanId: string;
        beanName: string;
        singleCups: number;
        setCups: number;
        oldestCreatedAt: number;
        oldestTicket: string | null;
        orderIds: Set<string>;
      }
    >();

    const queueList: QueueOrderItem[] = [];

    const addDemand = (
      beanId: string,
      beanName: string,
      cups: number,
      isFromSet: boolean,
      createdAtMs: number,
      ticket: string | null,
      orderId: string
    ) => {
      if (cups <= 0) return;
      const existing = beanMap.get(beanId) ?? {
        beanId,
        beanName,
        singleCups: 0,
        setCups: 0,
        oldestCreatedAt: createdAtMs,
        oldestTicket: ticket,
        orderIds: new Set<string>(),
      };

      if (isFromSet) {
        existing.setCups += cups;
      } else {
        existing.singleCups += cups;
      }

      if (createdAtMs < existing.oldestCreatedAt) {
        existing.oldestCreatedAt = createdAtMs;
        existing.oldestTicket = ticket;
      }
      existing.orderIds.add(orderId);
      beanMap.set(beanId, existing);
    };

    orders.forEach((order) => {
      if (order.status !== "pending") return;
      const createdAtMs =
        order.createdAt && typeof (order.createdAt as { toMillis?: () => number }).toMillis === "function"
          ? (order.createdAt as { toMillis: () => number }).toMillis()
          : now;
      const elapsedMs = Math.max(0, now - createdAtMs);

      (order.items || []).forEach((cartItem, idx) => {
        // 提供側で「渡済（served）」になった瞬間に自動消滅
        if (cartItem.served) return;

        const rawId = baseItemId(cartItem.id);
        const menuDef = menuById.get(rawId) ?? menuByName.get(cartItem.name);
        const itemCategory = menuDef?.category ?? cartItem.category;

        if (itemCategory !== activeCategory) return;

        // 1. キューモード用（1杯ずつ注文順）のデータ追加
        queueList.push({
          key: `${order.id}-${cartItem.id}-${idx}`,
          orderId: order.id,
          orderNumber: order.orderNumber,
          ticketNumber: order.ticketNumber ?? null,
          itemName: cartItem.name,
          temperature: cartItem.temperature,
          quantity: cartItem.quantity,
          elapsedMs,
          isUrgent: elapsedMs >= urgentThresholdMs,
        });

        // 2. バッチ指示モード用の豆別集計
        if (menuDef?.isSet && Array.isArray(menuDef.setBeanIds) && menuDef.setBeanIds.length > 0) {
          const cupsPerBean = menuDef.setCupsPerBean ?? 0;
          menuDef.setBeanIds.forEach((targetBeanId) => {
            const targetBean = menuById.get(targetBeanId);
            const targetName = targetBean?.name ?? targetBeanId;
            addDemand(
              targetBeanId,
              targetName,
              cartItem.quantity * cupsPerBean,
              true,
              createdAtMs,
              order.ticketNumber ?? null,
              order.id
            );
          });
        } else {
          const targetId = menuDef?.id ?? cartItem.name;
          const targetName = menuDef?.name ?? cartItem.name;
          addDemand(
            targetId,
            targetName,
            cartItem.quantity,
            false,
            createdAtMs,
            order.ticketNumber ?? null,
            order.id
          );
        }
      });
    });

    // 重み計算：長時間待機を最優先しつつ、同時間帯なら杯数・伝票数が多い豆を上位へ
    // スコア = 最古注文の待機秒数 + (必要杯数 × 30) + (絡んでいる伝票数 × 15)
    const tasks: BeanBatchTask[] = Array.from(beanMap.values()).map((info) => {
      const totalCups = Math.round((info.singleCups + info.setCups) * 10) / 10;
      const singleCups = Math.round(info.singleCups * 10) / 10;
      const setCups = Math.round(info.setCups * 10) / 10;
      const recommendedBatches = Math.max(1, Math.ceil(totalCups / CUPS_PER_BATCH));
      const oldestOrderMs = Math.max(0, now - info.oldestCreatedAt);
      const waitSeconds = Math.floor(oldestOrderMs / 1000);
      const orderCount = info.orderIds.size;
      const priorityScore = waitSeconds + totalCups * 30 + orderCount * 15;

      return {
        beanId: info.beanId,
        beanName: info.beanName,
        totalCups,
        singleCups,
        setCups,
        recommendedBatches,
        oldestOrderMs,
        oldestTicket: info.oldestTicket,
        orderCount,
        priorityScore,
        isUrgent: oldestOrderMs >= urgentThresholdMs,
      };
    });

    // ソート順：
    // 1. 長時間待機アラート（isUrgent）が最優先で割り込み（より長く待っている順）
    // 2. 優先度スコアが高い順
    tasks.sort((a, b) => {
      if (a.isUrgent !== b.isUrgent) return a.isUrgent ? -1 : 1;
      if (a.isUrgent && b.isUrgent) return b.oldestOrderMs - a.oldestOrderMs;
      return b.priorityScore - a.priorityScore;
    });

    // キューモードは純粋な先着順（経過時間が長い順）
    queueList.sort((a, b) => b.elapsedMs - a.elapsedMs);

    const cupsSum = Math.round(tasks.reduce((s, t) => s + t.totalCups, 0) * 10) / 10;
    const batchesSum = tasks.reduce((s, t) => s + t.recommendedBatches, 0);

    return {
      batchTasks: tasks,
      queueItems: queueList,
      totalCupsInTab: cupsSum,
      totalBatchesInTab: batchesSum,
    };
  }, [orders, activeCategory, menuById, menuByName, urgentMinutes, now]);

  const currentMode = getLaneMode(activeCategory);

  if (isOrdersLoading) {
    return <div className="text-center py-24 text-zinc-400 text-sm tracking-wide">オーダーを読み込み中…</div>;
  }

  return (
    <div className="space-y-4 select-none">
      {/* 1. カテゴリ別タブバー（iPadごとに担当カテゴリを選択・自動記憶） */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-2 rounded-xl border border-zinc-200 shadow-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          {categories.map((cat) => {
            const isSelected = cat.name === activeCategory;
            const stat = categoryStats[cat.name] ?? { pendingCount: 0, hasUrgent: false };
            return (
              <button
                key={cat.id}
                onClick={() => handleSelectCategory(cat.name)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-extrabold transition-all ${
                  isSelected
                    ? "bg-zinc-900 text-white shadow-sm"
                    : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                }`}
              >
                <span>{cat.name}</span>
                {stat.pendingCount > 0 && (
                  <span
                    className={`min-w-[22px] h-[22px] px-1.5 rounded-full text-xs font-black flex items-center justify-center tnum ${
                      stat.hasUrgent
                        ? "bg-red-600 text-white animate-pulse"
                        : isSelected
                        ? "bg-amber-500 text-zinc-950"
                        : "bg-zinc-300 text-zinc-800"
                    }`}
                  >
                    {stat.pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 pr-1">
          {/* 表示形式の切替（バッチ指示 vs 1杯ずつ注文順） */}
          <button
            onClick={() => toggleLaneMode(activeCategory)}
            className="px-3 py-2 rounded-lg text-xs font-bold bg-zinc-100 hover:bg-zinc-200 text-zinc-700 border border-zinc-200 transition-colors"
            title="このカテゴリの表示形式を切り替えます（端末ごとに保存）"
          >
            表示: {currentMode === "batch" ? "優先バッチ指示" : "1杯ずつ注文順"}
          </button>

          <button
            onClick={onToggleSound}
            className={`px-3 py-2 rounded-lg text-xs font-bold border transition-colors ${
              soundOn
                ? "bg-zinc-900 text-amber-400 border-zinc-900"
                : "bg-white text-zinc-500 border-zinc-200"
            }`}
          >
            {soundOn ? "🔔 通知音 ON" : "🔕 通知音 OFF"}
          </button>
        </div>
      </div>

      {/* 2. 司令塔ステータスバー */}
      <div className="bg-zinc-900 text-white rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-6">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-400">
              {activeCategory} LANE — HEAD BARISTA
            </div>
            <div className="text-base sm:text-lg font-extrabold tracking-tight mt-0.5 flex items-center gap-2">
              <span>
                {currentMode === "batch"
                  ? `${activeCategory} 優先指示ボード`
                  : `${activeCategory} 注文順キュー`}
              </span>
              <span className="text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                提供側タップで自動消滅
              </span>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-5 pl-5 border-l border-zinc-700">
            <div>
              <div className="text-[10px] text-zinc-400 font-bold">未提供合計</div>
              <div className="text-2xl font-black tnum text-amber-400">
                {currentMode === "batch"
                  ? totalCupsInTab
                  : queueItems.reduce((s, q) => s + q.quantity, 0)}
                <span className="text-xs font-bold text-zinc-300 ml-1">杯分</span>
              </div>
            </div>
            {currentMode === "batch" && (
              <div>
                <div className="text-[10px] text-zinc-400 font-bold">総推奨バッチ</div>
                <div className="text-2xl font-black tnum text-white">
                  {totalBatchesInTab}
                  <span className="text-xs font-bold text-zinc-300 ml-1">回抽出</span>
                </div>
              </div>
            )}
          </div>
        </div>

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
      </div>

      {/* 3A. バッチ指示モード（ドリップ用：優先 1位から順に割り振り） */}
      {currentMode === "batch" && (
        <>
          {batchTasks.length === 0 ? (
            <div className="bg-white rounded-xl border border-zinc-200 py-20 text-center">
              <div className="text-lg font-extrabold text-zinc-700">
                現在、「{activeCategory}」の待機注文はありません
              </div>
              <p className="text-xs text-zinc-400 mt-1.5">
                注文が入ると、待機時間と杯数から優先順位と推奨抽出回数が自動算出されます
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {batchTasks.map((task, index) => {
                const rank = index + 1;
                const isTop = rank === 1 && !task.isUrgent;

                return (
                  <div
                    key={task.beanId}
                    className={`relative rounded-2xl p-5 flex flex-col justify-between transition-all ${
                      task.isUrgent
                        ? "bg-red-50/90 border-4 border-red-600 shadow-lg ring-4 ring-red-600/15"
                        : isTop
                        ? "bg-white border-2 border-zinc-900 shadow-md"
                        : "bg-white border border-zinc-200 shadow-sm"
                    }`}
                  >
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

                        <span
                          className={`text-xs font-extrabold tnum px-2 py-0.5 rounded ${
                            task.isUrgent ? "bg-red-100 text-red-700" : "bg-zinc-100 text-zinc-500"
                          }`}
                        >
                          最大待機 {formatElapsed(Math.floor(task.oldestOrderMs / 1000))}
                          {task.oldestTicket ? ` (No.${task.oldestTicket})` : ""}
                        </span>
                      </div>

                      <h2
                        className={`text-xl font-black leading-snug mb-4 ${
                          task.isUrgent ? "text-red-950" : "text-zinc-900"
                        }`}
                      >
                        {task.beanName}
                      </h2>
                    </div>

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
                        {task.setCups > 0 && (
                          <div className="text-[10px] font-bold text-amber-700 mt-1">
                            単品 {task.singleCups} ＋ セット {task.setCups}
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
        </>
      )}

      {/* 3B. 1杯ずつ注文順モード（アレンジ用：先着順に1つずつ作成） */}
      {currentMode === "queue" && (
        <>
          {queueItems.length === 0 ? (
            <div className="bg-white rounded-xl border border-zinc-200 py-20 text-center">
              <div className="text-lg font-extrabold text-zinc-700">
                現在、「{activeCategory}」の待機注文はありません
              </div>
              <p className="text-xs text-zinc-400 mt-1.5">
                注文が入ると、古い順（先着順）に自動で並びます
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {queueItems.map((item, idx) => (
                <div
                  key={item.key}
                  className={`rounded-xl p-4 flex flex-col justify-between transition-all ${
                    item.isUrgent
                      ? "bg-red-50 border-4 border-red-600 shadow-md"
                      : idx === 0
                      ? "bg-white border-2 border-zinc-900 shadow-sm"
                      : "bg-white border border-zinc-200"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-2">
                        {item.isUrgent ? (
                          <span className="bg-red-600 text-white text-[11px] font-black px-2.5 py-0.5 rounded-full animate-pulse">
                            🚨 最優先
                          </span>
                        ) : (
                          <span className="bg-zinc-900 text-white text-xs font-black px-2.5 py-0.5 rounded-full tnum">
                            #{idx + 1}
                          </span>
                        )}
                        <span className="text-sm font-black text-zinc-900 tnum">
                          {item.ticketNumber ? `No.${item.ticketNumber}` : `注文 #${item.orderNumber}`}
                        </span>
                      </div>

                      <span
                        className={`text-xs font-extrabold tnum px-2 py-0.5 rounded ${
                          item.isUrgent ? "bg-red-100 text-red-700" : "bg-zinc-100 text-zinc-500"
                        }`}
                      >
                        待機 {formatElapsed(Math.floor(item.elapsedMs / 1000))}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 mt-2">
                      {item.temperature && (
                        <span
                          className={`text-xs font-black px-2 py-1 rounded shrink-0 ${
                            item.temperature === "Hot"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-sky-100 text-sky-800"
                          }`}
                        >
                          {item.temperature === "Hot" ? "HOT" : "ICE"}
                        </span>
                      )}
                      <span className="text-lg font-black text-zinc-900 leading-snug">
                        {item.itemName}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-zinc-100 flex items-baseline justify-between">
                    <span className="text-xs font-bold text-zinc-400">数量</span>
                    <span className="text-2xl font-black text-zinc-900 tnum">
                      {item.quantity}
                      <span className="text-xs font-bold text-zinc-500 ml-1">杯</span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}