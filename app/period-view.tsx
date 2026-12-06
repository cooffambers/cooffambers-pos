"use client";

import { useState, useEffect, useMemo } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../lib/firebase";
import { Order, EventDef, MenuItem, RawMenuItem, SetComponent } from "../lib/types";
import { orderEventKey } from "../lib/stores";
import { baseItemId } from "../lib/utils";
import { InfoTip } from "../lib/info";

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

interface MenuDocSnapshot {
  items: MenuItem[];
}

export default function PeriodView({
  allEvents,
  currentEventId,
}: {
  allEvents: EventDef[];
  currentEventId: string;
}) {
  const [selectedEventIds, setSelectedEventIds] = useState<string[]>([currentEventId]);
  const [allOrders, setAllOrders] = useState<Order[]>([]);
  const [menusMap, setMenusMap] = useState<Record<string, MenuDocSnapshot>>({});
  const [isLoading, setIsLoading] = useState(true);

  // 表示タブ・フィルタ
  const [activeSubTab, setActiveSubTab] = useState<"sold" | "consumed" | "daily" | "hourly">("sold");
  const [categoryFilter, setCategoryFilter] = useState<string>("すべて");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortBy, setSortBy] = useState<"qty" | "rev">("qty");

  // 現在の出店IDが変わったらデフォルト選択を合わせる
  useEffect(() => {
    setSelectedEventIds((prev) => (prev.length === 0 ? [currentEventId] : prev));
  }, [currentEventId]);

  useEffect(() => {
    const unsubOrders = onSnapshot(
      collection(db, "orders"),
      (snap) => {
        const list: Order[] = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() } as Order));
        setAllOrders(list);
        setIsLoading(false);
      },
      (err) => {
        console.error("注文集計エラー:", err);
        setIsLoading(false);
      }
    );

    const unsubMenus = onSnapshot(collection(db, "menus"), (snap) => {
      const nextMap: Record<string, MenuDocSnapshot> = {};
      snap.forEach((d) => {
        const rawItems = (d.data().items || []) as RawMenuItem[];
        const items: MenuItem[] = rawItems.map((it) => {
          const isSet = Boolean(it.isSet);
          return {
            id: String(it.id ?? ""),
            name: String(it.name ?? ""),
            price: Number(it.price ?? 0),
            category: String(it.category ?? ""),
            soldOut: Boolean(it.soldOut),
            hideInRegister: Boolean(it.hideInRegister),
            ...(isSet && {
              isSet: true,
              setComponents: parseSetComponents(it),
            }),
          };
        });
        nextMap[d.id] = { items };
      });
      setMenusMap(nextMap);
    });

    return () => {
      unsubOrders();
      unsubMenus();
    };
  }, []);

  const toggleEventSelection = (id: string) => {
    setSelectedEventIds((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  };

  // 選択された出店に属する注文データ
  const targetOrders = useMemo(() => {
    const set = new Set(selectedEventIds);
    return allOrders.filter((o) => set.has(orderEventKey(o)));
  }, [allOrders, selectedEventIds]);

  const validOrders = useMemo(
    () => targetOrders.filter((o) => o.status !== "cancelled"),
    [targetOrders]
  );
  const cancelledOrders = useMemo(
    () => targetOrders.filter((o) => o.status === "cancelled"),
    [targetOrders]
  );

  // 集計ロジック（全体KPI / 日別 / レジ販売商品 / 実消費アイテム / 時間帯別）
  const analytics = useMemo(() => {
    const totalSales = validOrders.reduce((s, o) => s + (o.totalPrice || 0), 0);
    const totalOrdersCount = validOrders.length;
    const totalSoldCups = validOrders.reduce(
      (s, o) => s + (o.items || []).reduce((a, i) => a + (i.quantity || 0), 0),
      0
    );
    const avgOrderPrice = totalOrdersCount > 0 ? Math.round(totalSales / totalOrdersCount) : 0;
    const avgItemsPerOrder =
      totalOrdersCount > 0 ? Math.round((totalSoldCups / totalOrdersCount) * 10) / 10 : 0;

    // 1. レジ販売商品別の全件集計（HOT / ICE内訳・構成比付き）
    const soldMap: Record<
      string,
      {
        name: string;
        category: string;
        qty: number;
        hotQty: number;
        iceQty: number;
        rev: number;
      }
    > = {};

    // 2. 実消費アイテム別集計（単品＋セット展開の合算）
    const consumedMap: Record<
      string,
      {
        key: string;
        name: string;
        category: string;
        singleQty: number;
        setQty: number;
        totalQty: number;
        isSetOnly: boolean;
      }
    > = {};

    // 3. 日付別推移（1日目・2日目・3日目…）
    const dailyMap: Record<
      string,
      {
        date: string;
        sales: number;
        orderCount: number;
        itemCount: number;
      }
    > = {};

    // 4. 時間帯別集計（0〜23時）
    const hourly: { hour: number; sales: number; orders: number; cups: number }[] = Array.from(
      { length: 24 },
      (_, hour) => ({ hour, sales: 0, orders: 0, cups: 0 })
    );

    const allCats = new Set<string>();

    validOrders.forEach((order) => {
      const evKey = orderEventKey(order);
      const menuList = menusMap[evKey]?.items ?? [];
      const menuById = new Map<string, MenuItem>();
      const menuByName = new Map<string, MenuItem>();
      menuList.forEach((m) => {
        menuById.set(m.id, m);
        menuByName.set(m.name, m);
      });

      // 日別
      const dStr = order.date || "日付不明";
      if (!dailyMap[dStr]) {
        dailyMap[dStr] = { date: dStr, sales: 0, orderCount: 0, itemCount: 0 };
      }
      dailyMap[dStr].sales += order.totalPrice || 0;
      dailyMap[dStr].orderCount += 1;

      // 時間帯別
      let hourIdx = -1;
      if (order.createdAt && typeof order.createdAt.seconds === "number") {
        const dt = new Date(order.createdAt.seconds * 1000);
        hourIdx = dt.getHours();
      }
      if (hourIdx >= 0 && hourIdx < 24) {
        hourly[hourIdx].sales += order.totalPrice || 0;
        hourly[hourIdx].orders += 1;
      }

      (order.items || []).forEach((ci) => {
        const q = ci.quantity || 0;
        const rev = (ci.price || 0) * q;
        const rawId = baseItemId(ci.id);
        const menuDef = menuById.get(rawId) ?? menuByName.get(ci.name);
        const cat = menuDef?.category ?? ci.category ?? "未分類";
        allCats.add(cat);

        dailyMap[dStr].itemCount += q;
        if (hourIdx >= 0 && hourIdx < 24) {
          hourly[hourIdx].cups += q;
        }

        // レジ販売商品集計
        const soldKey = `${cat}__${ci.name}`;
        if (!soldMap[soldKey]) {
          soldMap[soldKey] = {
            name: ci.name,
            category: cat,
            qty: 0,
            hotQty: 0,
            iceQty: 0,
            rev: 0,
          };
        }
        soldMap[soldKey].qty += q;
        soldMap[soldKey].rev += rev;
        if (ci.temperature === "Hot") soldMap[soldKey].hotQty += q;
        if (ci.temperature === "Ice") soldMap[soldKey].iceQty += q;

        // 実消費アイテム集計（セット商品の場合は構成アイテムに展開して加算）
        const setComps = menuDef?.isSet && Array.isArray(menuDef.setComponents) ? menuDef.setComponents : [];
        if (setComps.length > 0) {
          setComps.forEach((comp) => {
            if (comp.quantity <= 0) return;
            const target = menuById.get(comp.itemId);
            const tName = target?.name ?? comp.itemId;
            const tCat = target?.category ?? cat;
            allCats.add(tCat);
            const cKey = `${tCat}__${tName}`;
            if (!consumedMap[cKey]) {
              consumedMap[cKey] = {
                key: cKey,
                name: tName,
                category: tCat,
                singleQty: 0,
                setQty: 0,
                totalQty: 0,
                isSetOnly: Boolean(target?.hideInRegister),
              };
            }
            const addQ = q * comp.quantity;
            consumedMap[cKey].setQty = Math.round((consumedMap[cKey].setQty + addQ) * 10) / 10;
            consumedMap[cKey].totalQty = Math.round((consumedMap[cKey].totalQty + addQ) * 10) / 10;
          });
        } else {
          const cKey = `${cat}__${ci.name}`;
          if (!consumedMap[cKey]) {
            consumedMap[cKey] = {
              key: cKey,
              name: ci.name,
              category: cat,
              singleQty: 0,
              setQty: 0,
              totalQty: 0,
              isSetOnly: Boolean(menuDef?.hideInRegister),
            };
          }
          consumedMap[cKey].singleQty = Math.round((consumedMap[cKey].singleQty + q) * 10) / 10;
          consumedMap[cKey].totalQty = Math.round((consumedMap[cKey].totalQty + q) * 10) / 10;
        }
      });
    });

    const soldList = Object.values(soldMap);
    const consumedList = Object.values(consumedMap);
    const dailyList = Object.values(dailyMap).sort((a, b) => a.date.localeCompare(b.date));

    const activeHours = hourly.filter((h) => h.orders > 0);
    const minHour = activeHours.length > 0 ? Math.max(0, activeHours[0].hour) : 9;
    const maxHour = activeHours.length > 0 ? Math.min(23, activeHours[activeHours.length - 1].hour) : 18;
    const hourlySlice = hourly.slice(minHour, maxHour + 1);
    const maxHourSales = Math.max(1, ...hourlySlice.map((h) => h.sales));

    return {
      totalSales,
      totalOrdersCount,
      totalSoldCups,
      avgOrderPrice,
      avgItemsPerOrder,
      soldList,
      consumedList,
      dailyList,
      hourlySlice,
      maxHourSales,
      categories: Array.from(allCats),
    };
  }, [validOrders, menusMap]);

  // フィルタ＆ソート済みの「全販売商品リスト」
  const filteredSoldList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return analytics.soldList
      .filter((item) => (categoryFilter === "すべて" ? true : item.category === categoryFilter))
      .filter((item) => (!q ? true : item.name.toLowerCase().includes(q)))
      .sort((a, b) => (sortBy === "qty" ? b.qty - a.qty || b.rev - a.rev : b.rev - a.rev || b.qty - a.qty));
  }, [analytics.soldList, categoryFilter, searchQuery, sortBy]);

  // フィルタ＆ソート済みの「実消費アイテムリスト」
  const filteredConsumedList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return analytics.consumedList
      .filter((item) => (categoryFilter === "すべて" ? true : item.category === categoryFilter))
      .filter((item) => (!q ? true : item.name.toLowerCase().includes(q)))
      .sort((a, b) => b.totalQty - a.totalQty);
  }, [analytics.consumedList, categoryFilter, searchQuery]);

  // CSV出力
  const exportCsv = () => {
    const rows: string[][] = [
      ["種別", "カテゴリ", "商品名", "販売数/合計消費数", "HOT数", "ICE数", "単品消費数", "セット経由消費数", "売上金額(円)"],
    ];
    analytics.soldList.forEach((it) => {
      rows.push([
        "レジ販売商品",
        it.category,
        it.name,
        String(it.qty),
        String(it.hotQty),
        String(it.iceQty),
        "",
        "",
        String(it.rev),
      ]);
    });
    analytics.consumedList.forEach((it) => {
      rows.push([
        "実消費アイテム(セット展開)",
        it.category,
        it.name,
        String(it.totalQty),
        "",
        "",
        String(it.singleQty),
        String(it.setQty),
        "",
      ]);
    });
    const csvContent = "\uFEFF" + rows.map((r) => r.map((v) => `"${v.replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cooffambers_analytics_${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (isLoading) {
    return <div className="text-center py-24 text-zinc-400 text-sm">集計データを読み込み中…</div>;
  }

  return (
    <div className="space-y-5">
      {/* 1. 集計対象の出店プロジェクト選択（複数選択で合算も可能） */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-stone-800 flex items-center gap-1.5">
              集計対象の出店を選択（複数選択で合算）
              <InfoTip text="「学祭3日間（模擬店）」のように複数日をまとめた出店の全体集計はもちろん、複数の出店にチェックを入れて合算集計もできます。" align="left" />
            </h2>
            <p className="text-xs text-stone-400 mt-0.5">
              選択中: {selectedEventIds.length}件の出店
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSelectedEventIds([currentEventId])}
              className="text-xs font-semibold px-2.5 py-1.5 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50"
            >
              現在の出店のみ
            </button>
            <button
              onClick={exportCsv}
              disabled={validOrders.length === 0}
              className="text-xs font-bold px-3 py-1.5 rounded-lg bg-stone-900 text-white hover:bg-stone-800 disabled:bg-stone-200 disabled:text-stone-400"
            >
              CSVダウンロード
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {allEvents.map((ev) => {
            const checked = selectedEventIds.includes(ev.id);
            return (
              <button
                key={ev.id}
                onClick={() => toggleEventSelection(ev.id)}
                className={`px-3 py-2 rounded-lg text-xs font-bold border transition-all flex items-center gap-1.5 ${
                  checked
                    ? "bg-zinc-900 text-white border-zinc-900 shadow-sm"
                    : "bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100"
                }`}
              >
                <span>{checked ? "✓" : "＋"}</span>
                <span>{ev.title}</span>
                {ev.isLegacy && (
                  <span className="text-[9px] px-1 rounded bg-stone-200 text-stone-600">旧データ</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. サマリーKPIカード（4指標） */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-xl border border-stone-200 p-4 shadow-[0_1px_3px_rgba(40,33,26,0.05)]">
          <div className="text-[11px] font-bold text-stone-400">総売上金額</div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-stone-900 mt-1 tnum">
            ¥{analytics.totalSales.toLocaleString()}
          </div>
          {cancelledOrders.length > 0 && (
            <div className="text-[11px] text-red-500 mt-1">取消 {cancelledOrders.length}件除外</div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-stone-200 p-4 shadow-[0_1px_3px_rgba(40,33,26,0.05)]">
          <div className="text-[11px] font-bold text-stone-400">総販売杯数・個数</div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-stone-900 mt-1 tnum">
            {analytics.totalSoldCups.toLocaleString()}
            <span className="text-xs font-bold text-stone-400 ml-1">点</span>
          </div>
          <div className="text-[11px] text-stone-500 mt-1 tnum">会計 {analytics.totalOrdersCount}組</div>
        </div>

        <div className="bg-white rounded-xl border border-stone-200 p-4 shadow-[0_1px_3px_rgba(40,33,26,0.05)]">
          <div className="text-[11px] font-bold text-stone-400">平均客単価</div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-amber-700 mt-1 tnum">
            ¥{analytics.avgOrderPrice.toLocaleString()}
          </div>
          <div className="text-[11px] text-stone-500 mt-1">1会計あたりの平均金額</div>
        </div>

        <div className="bg-white rounded-xl border border-stone-200 p-4 shadow-[0_1px_3px_rgba(40,33,26,0.05)]">
          <div className="text-[11px] font-bold text-stone-400">1会計あたり平均品数</div>
          <div className="text-2xl sm:text-3xl font-black font-mono text-stone-900 mt-1 tnum">
            {analytics.avgItemsPerOrder}
            <span className="text-xs font-bold text-stone-400 ml-1">品 / 組</span>
          </div>
          <div className="text-[11px] text-stone-500 mt-1">セット・併売効果の目安</div>
        </div>
      </div>

      {/* 3. 分析モード切り替えタブ */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] overflow-hidden">
        <div className="flex flex-wrap border-b border-stone-200 bg-stone-50/70 p-1.5 gap-1">
          {[
            { id: "sold", label: `全商品の売れ行き（${analytics.soldList.length}品）` },
            { id: "consumed", label: `実消費アイテム・豆別（セット合算）` },
            { id: "daily", label: `日付別推移（${analytics.dailyList.length}日分）` },
            { id: "hourly", label: "時間帯別ピーク分析" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveSubTab(tab.id as typeof activeSubTab)}
              className={`px-3.5 py-2 rounded-lg text-xs font-extrabold transition-colors ${
                activeSubTab === tab.id
                  ? "bg-zinc-900 text-white shadow-sm"
                  : "text-stone-600 hover:bg-stone-200/60"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 3A. 全商品の売れ行き（TOP10制限なし・全件表示） */}
        {activeSubTab === "sold" && (
          <div className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {["すべて", ...analytics.categories].map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
                      categoryFilter === cat
                        ? "bg-stone-800 text-white"
                        : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="商品名で検索..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="px-2.5 py-1.5 border border-stone-300 rounded-md text-xs focus:outline-none focus:border-stone-800 w-40"
                />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as "qty" | "rev")}
                  className="px-2.5 py-1.5 border border-stone-300 rounded-md text-xs font-bold bg-white"
                >
                  <option value="qty">販売数順</option>
                  <option value="rev">売上金額順</option>
                </select>
              </div>
            </div>

            {filteredSoldList.length === 0 ? (
              <div className="py-12 text-center text-stone-400 text-sm">該当する販売データがありません。</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200 text-[11px] font-bold text-stone-400 uppercase">
                      <th className="py-2.5 pr-3 w-10">順位</th>
                      <th className="py-2.5 px-2">カテゴリ</th>
                      <th className="py-2.5 px-2">商品名</th>
                      <th className="py-2.5 px-2 text-right">販売数</th>
                      <th className="py-2.5 px-2 text-right">HOT / ICE 内訳</th>
                      <th className="py-2.5 px-2 text-right">売上金額</th>
                      <th className="py-2.5 pl-2 text-right">売上構成比</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {filteredSoldList.map((item, idx) => {
                      const share =
                        analytics.totalSales > 0
                          ? Math.round((item.rev / analytics.totalSales) * 1000) / 10
                          : 0;
                      const hasTemp = item.hotQty > 0 || item.iceQty > 0;
                      return (
                        <tr key={`${item.category}-${item.name}`} className="hover:bg-stone-50/80">
                          <td className="py-2.5 pr-3 font-mono font-bold text-stone-400 tnum">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-2">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-stone-100 text-stone-600">
                              {item.category}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 font-bold text-stone-900">{item.name}</td>
                          <td className="py-2.5 px-2 text-right font-mono font-black text-stone-900 tnum">
                            {item.qty}
                          </td>
                          <td className="py-2.5 px-2 text-right text-xs font-mono tnum">
                            {hasTemp ? (
                              <span>
                                <span className="text-red-600 font-bold">H:{item.hotQty}</span>
                                <span className="text-stone-300 mx-1">/</span>
                                <span className="text-blue-600 font-bold">I:{item.iceQty}</span>
                              </span>
                            ) : (
                              <span className="text-stone-300">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono font-bold text-stone-800 tnum">
                            ¥{item.rev.toLocaleString()}
                          </td>
                          <td className="py-2.5 pl-2 text-right font-mono text-xs text-stone-500 tnum">
                            {share}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 3B. 実消費アイテム・豆別集計（単品＋セット展開合算） */}
        {activeSubTab === "consumed" && (
          <div className="p-5 space-y-4">
            <div className="bg-amber-50/70 border border-amber-200/80 rounded-lg p-3 text-xs text-amber-900">
              飲み比べセットやペアリングセットの注文を分解し、<strong>「それぞれの豆・フードが実際に合計何杯（何個）消費されたか」</strong>を算出した一覧です。次回の豆の焙煎量・仕入れ数の決定に使えます。
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {["すべて", ...analytics.categories].map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors ${
                      categoryFilter === cat
                        ? "bg-stone-800 text-white"
                        : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <input
                type="text"
                placeholder="豆・アイテム名で検索..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="px-2.5 py-1.5 border border-stone-300 rounded-md text-xs focus:outline-none focus:border-stone-800 w-44"
              />
            </div>

            {filteredConsumedList.length === 0 ? (
              <div className="py-12 text-center text-stone-400 text-sm">消費データがありません。</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200 text-[11px] font-bold text-stone-400 uppercase">
                      <th className="py-2.5 pr-3 w-10">順位</th>
                      <th className="py-2.5 px-2">カテゴリ</th>
                      <th className="py-2.5 px-2">豆・アイテム名</th>
                      <th className="py-2.5 px-2 text-right">単品販売分</th>
                      <th className="py-2.5 px-2 text-right">セット経由消費</th>
                      <th className="py-2.5 pl-2 text-right">実消費合計</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {filteredConsumedList.map((item, idx) => (
                      <tr key={item.key} className="hover:bg-stone-50/80">
                        <td className="py-2.5 pr-3 font-mono font-bold text-stone-400 tnum">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-2">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-stone-100 text-stone-600">
                            {item.category}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 font-bold text-stone-900 flex items-center gap-1.5">
                          <span>{item.name}</span>
                          {item.isSetOnly && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-purple-100 text-purple-700">
                              セット専用
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-stone-600 tnum">
                          {item.singleQty}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold text-amber-700 tnum">
                          {item.setQty > 0 ? `+${item.setQty}` : "0"}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono font-black text-stone-900 tnum">
                          {item.totalQty} <span className="text-xs font-normal text-stone-400">杯/個</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 3C. 日付別推移（学祭1日目・2日目・3日目の比較） */}
        {activeSubTab === "daily" && (
          <div className="p-5">
            {analytics.dailyList.length === 0 ? (
              <div className="py-12 text-center text-stone-400 text-sm">日付データがありません。</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200 text-[11px] font-bold text-stone-400 uppercase">
                      <th className="py-2.5 pr-3">日程</th>
                      <th className="py-2.5 px-2">日付</th>
                      <th className="py-2.5 px-2 text-right">会計組数</th>
                      <th className="py-2.5 px-2 text-right">販売杯数・個数</th>
                      <th className="py-2.5 px-2 text-right">客単価</th>
                      <th className="py-2.5 pl-2 text-right">日別売上</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {analytics.dailyList.map((d, idx) => {
                      const avg = d.orderCount > 0 ? Math.round(d.sales / d.orderCount) : 0;
                      return (
                        <tr key={d.date} className="hover:bg-stone-50/80">
                          <td className="py-3 pr-3 font-bold text-stone-500">Day {idx + 1}</td>
                          <td className="py-3 px-2 font-mono font-bold text-stone-900 tnum">{d.date}</td>
                          <td className="py-3 px-2 text-right font-mono text-stone-700 tnum">{d.orderCount}組</td>
                          <td className="py-3 px-2 text-right font-mono text-stone-700 tnum">{d.itemCount}点</td>
                          <td className="py-3 px-2 text-right font-mono text-stone-600 tnum">¥{avg.toLocaleString()}</td>
                          <td className="py-3 pl-2 text-right font-mono font-black text-stone-900 tnum">
                            ¥{d.sales.toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 3D. 時間帯別ピーク分析 */}
        {activeSubTab === "hourly" && (
          <div className="p-5 space-y-3">
            <p className="text-xs text-stone-500">
              1時間ごとの売上金額と販売杯数の推移です。混み合う時間帯のシフト配置や抽出オペレーションの振り返りに使えます。
            </p>
            {validOrders.length === 0 ? (
              <div className="py-12 text-center text-stone-400 text-sm">注文データがありません。</div>
            ) : (
              <div className="space-y-2 pt-2">
                {analytics.hourlySlice.map((h) => {
                  const pct = Math.round((h.sales / analytics.maxHourSales) * 100);
                  return (
                    <div key={h.hour} className="flex items-center gap-3 text-xs">
                      <div className="w-14 font-mono font-bold text-stone-600 shrink-0 tnum">
                        {String(h.hour).padStart(2, "0")}:00
                      </div>
                      <div className="flex-1 bg-stone-100 rounded-md h-6 overflow-hidden relative">
                        <div
                          className="bg-zinc-900 h-full rounded-md transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="w-36 text-right font-mono shrink-0 tnum">
                        <span className="font-black text-stone-900">¥{h.sales.toLocaleString()}</span>
                        <span className="text-stone-400 ml-1.5">({h.cups}点)</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}