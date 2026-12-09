"use client";

import React, { useState, useCallback, useMemo, useEffect } from "react";
import { collection, query, where, getDocs, doc, getDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import {
  Order,
  MenuItem,
  RawMenuItem,
  SetComponent,
  AlertSettings,
  DEFAULT_ALERT_SETTINGS,
} from "../lib/types";
import { escapeCsv, baseItemId, parseToNumber } from "../lib/utils";
import { useToast } from "../lib/toast";
import { InfoTip } from "../lib/info";
import { StoreDef, MAIN_STORE_ID, menuDocId, orderStoreId } from "../lib/stores";

const toDateStr = (d: Date) => d.toISOString().split("T")[0];

function toMillis(val: unknown): number | null {
  if (!val) return null;
  if (typeof val === "number") return val;
  if (val instanceof Date) return val.getTime();
  if (
    typeof val === "object" &&
    val !== null &&
    "toMillis" in val &&
    typeof (val as { toMillis: () => number }).toMillis === "function"
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  if (
    typeof val === "object" &&
    val !== null &&
    "seconds" in val &&
    typeof (val as { seconds: number }).seconds === "number"
  ) {
    return (val as { seconds: number }).seconds * 1000;
  }
  return null;
}

function formatDurationSec(sec: number | null): string {
  if (sec === null || Number.isNaN(sec) || sec < 0) return "-";
  const rounded = Math.round(sec);
  const m = Math.floor(rounded / 60);
  const s = rounded % 60;
  if (m === 0) return `${s}秒`;
  return `${m}分${String(s).padStart(2, "0")}秒`;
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

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const csv =
    "\uFEFF" +
    [
      headers.map((h) => escapeCsv(h)).join(","),
      ...rows.map((r) => r.map((v) => (typeof v === "number" ? v : escapeCsv(v))).join(",")),
    ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function PeriodView({
  stores,
  alertSettings = DEFAULT_ALERT_SETTINGS,
}: {
  stores: StoreDef[];
  alertSettings?: AlertSettings;
}) {
  const { showError } = useToast();
  const today = useMemo(() => new Date(), []);
  const defaultFrom = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return toDateStr(d);
  }, []);

  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(toDateStr(today));
  const [loading, setLoading] = useState(false);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [menusByKey, setMenusByKey] = useState<Record<string, MenuItem[]>>({});
  const [storeFilter, setStoreFilter] = useState("all");
  const [expandSetItems, setExpandSetItems] = useState(false);
  const [showAllProducts, setShowAllProducts] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [overThresholdMin, setOverThresholdMin] = useState<number>(alertSettings.periodOverMin);

  useEffect(() => {
    setOverThresholdMin(alertSettings.periodOverMin);
  }, [alertSettings.periodOverMin]);

  const storeLabel =
    storeFilter === "all" ? null : stores.find((s) => s.id === storeFilter)?.name ?? storeFilter;

  const fetchRange = useCallback(async () => {
    if (from > to) {
      showError("開始日は終了日より前にしてください。");
      return;
    }
    setLoading(true);
    try {
      const q = query(collection(db, "orders"), where("date", ">=", from), where("date", "<=", to));
      const snap = await getDocs(q);
      const data: Order[] = [];
      const menuKeys = new Set<string>();

      snap.forEach((d) => {
        const order = { id: d.id, ...d.data() } as Order;
        data.push(order);
        if (order.date) {
          menuKeys.add(menuDocId(order.date, orderStoreId(order)));
        }
      });

      const menuEntries = await Promise.all(
        Array.from(menuKeys).map(async (mKey) => {
          try {
            const mSnap = await getDoc(doc(db, "menus", mKey));
            if (!mSnap.exists()) return [mKey, [] as MenuItem[]] as const;
            const rawItems = (mSnap.data().items || []) as RawMenuItem[];
            const parsed: MenuItem[] = rawItems.map((item) => {
              const isSet = Boolean(item.isSet);
              return {
                id: String(item.id ?? ""),
                name: String(item.name ?? ""),
                price: parseToNumber(String(item.price ?? 0)),
                category: String(item.category ?? "その他"),
                soldOut: Boolean(item.soldOut),
                ...(isSet && {
                  isSet: true,
                  setComponents: parseSetComponents(item),
                }),
              };
            });
            return [mKey, parsed] as const;
          } catch {
            return [mKey, [] as MenuItem[]] as const;
          }
        })
      );

      setMenusByKey(Object.fromEntries(menuEntries));
      setOrders(data);
    } catch (e) {
      console.error(e);
      showError("データの取得に失敗しました。");
    } finally {
      setLoading(false);
    }
  }, [from, to, showError]);

  const validOrders = useMemo(() => {
    if (!orders) return [];
    return orders
      .filter((o) => {
        if (o.status === "cancelled") return false;
        if (storeFilter !== "all" && orderStoreId(o) !== storeFilter) return false;
        return true;
      })
      .sort((a, b) => (toMillis(a.createdAt) ?? 0) - (toMillis(b.createdAt) ?? 0));
  }, [orders, storeFilter]);

  const resolveOrderItems = useCallback(
    (order: Order) => {
      const mKey = menuDocId(order.date, orderStoreId(order));
      const dayMenu = menusByKey[mKey] ?? [];
      const byId = new Map(dayMenu.map((m) => [m.id, m]));
      const byName = new Map(dayMenu.map((m) => [m.name, m]));

      const units: {
        key: string;
        name: string;
        temperature: string;
        category: string;
        quantity: number;
        sales: number;
        fromSet: string | null;
      }[] = [];

      for (const item of order.items ?? []) {
        const rawId = baseItemId(item.id);
        const master = byId.get(rawId) ?? byName.get(item.name);
        const comps = master?.isSet ? master.setComponents ?? [] : [];

        if (expandSetItems && comps.length > 0) {
          const totalSubQty = comps.reduce((sum, c) => sum + (c.quantity || 0), 0) || 1;
          for (const comp of comps) {
            if (comp.quantity <= 0) continue;
            const target = byId.get(comp.itemId);
            const targetName = target?.name ?? comp.itemId;
            const targetCat = target?.category ?? master?.category ?? item.category ?? "その他";
            const subQty = Math.round(item.quantity * comp.quantity * 10) / 10;
            const allocatedSales = Math.round(
              (item.price * item.quantity * comp.quantity) / totalSubQty
            );
            units.push({
              key: `${targetName}__`,
              name: targetName,
              temperature: "",
              category: targetCat,
              quantity: subQty,
              sales: allocatedSales,
              fromSet: item.name,
            });
          }
        } else {
          const temp = item.temperature ?? "";
          units.push({
            key: `${item.name}__${temp}`,
            name: item.name,
            temperature: temp,
            category: item.category || master?.category || "その他",
            quantity: item.quantity,
            sales: item.price * item.quantity,
            fromSet: null,
          });
        }
      }

      return units;
    },
    [menusByKey, expandSetItems]
  );

  const agg = useMemo(() => {
    if (!orders) return null;

    let totalSales = 0;
    const validCount = validOrders.length;
    let totalItemsCount = 0;

    const durationsSec: number[] = [];
    const overThresholdSec = Math.max(1, overThresholdMin) * 60;
    let overThresholdCount = 0;

    const dailyMap = new Map<
      string,
      { date: string; sales: number; count: number; items: number; durations: number[] }
    >();

    const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: `${String(hour).padStart(2, "0")}:00`,
      orders: 0,
      items: 0,
      sales: 0,
      durations: [] as number[],
    }));

    const productMap = new Map<
      string,
      {
        key: string;
        name: string;
        temperature: string;
        category: string;
        quantity: number;
        sales: number;
        fromSetCount: number;
      }
    >();

    for (const o of validOrders) {
      totalSales += o.totalPrice;

      if (!dailyMap.has(o.date)) {
        dailyMap.set(o.date, { date: o.date, sales: 0, count: 0, items: 0, durations: [] });
      }
      const dEntry = dailyMap.get(o.date)!;
      dEntry.sales += o.totalPrice;
      dEntry.count += 1;

      const createdMs = toMillis(o.createdAt);
      const completedMs = toMillis(o.completedAt);
      let validDurSec: number | null = null;

      if (
        o.status === "completed" &&
        !o.handedAtRegister &&
        createdMs !== null &&
        completedMs !== null &&
        completedMs >= createdMs
      ) {
        const diff = (completedMs - createdMs) / 1000;
        if (diff <= 7200) {
          validDurSec = diff;
          durationsSec.push(diff);
          dEntry.durations.push(diff);
          if (diff >= overThresholdSec) overThresholdCount += 1;
        }
      }

      const hour = createdMs !== null ? new Date(createdMs).getHours() : null;
      if (hour !== null) {
        hourlyBuckets[hour].orders += 1;
        hourlyBuckets[hour].sales += o.totalPrice;
        if (validDurSec !== null) hourlyBuckets[hour].durations.push(validDurSec);
      }

      const units = resolveOrderItems(o);
      for (const u of units) {
        totalItemsCount = Math.round((totalItemsCount + u.quantity) * 10) / 10;
        dEntry.items = Math.round((dEntry.items + u.quantity) * 10) / 10;
        if (hour !== null) {
          hourlyBuckets[hour].items = Math.round((hourlyBuckets[hour].items + u.quantity) * 10) / 10;
        }

        if (!productMap.has(u.key)) {
          productMap.set(u.key, {
            key: u.key,
            name: u.name,
            temperature: u.temperature,
            category: u.category,
            quantity: 0,
            sales: 0,
            fromSetCount: 0,
          });
        }
        const pEntry = productMap.get(u.key)!;
        pEntry.quantity = Math.round((pEntry.quantity + u.quantity) * 10) / 10;
        pEntry.sales += u.sales;
        if (u.fromSet) {
          pEntry.fromSetCount = Math.round((pEntry.fromSetCount + u.quantity) * 10) / 10;
        }
      }
    }

    const dailyArr = Array.from(dailyMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        ...d,
        avgSec:
          d.durations.length > 0
            ? d.durations.reduce((s, v) => s + v, 0) / d.durations.length
            : null,
      }));

    const activeHours = hourlyBuckets.filter((b) => b.orders > 0);
    const hourlyArr =
      activeHours.length === 0
        ? []
        : hourlyBuckets
            .slice(activeHours[0].hour, activeHours[activeHours.length - 1].hour + 1)
            .map((b) => ({
              ...b,
              avgSec:
                b.durations.length > 0
                  ? b.durations.reduce((s, v) => s + v, 0) / b.durations.length
                  : null,
            }));

    const maxDaily = Math.max(1, ...dailyArr.map((d) => d.sales));
    const maxHourlySales = Math.max(1, ...hourlyArr.map((h) => h.sales));
    const rankingArr = Array.from(productMap.values()).sort(
      (a, b) => b.quantity - a.quantity || b.sales - a.sales
    );

    const days = dailyArr.length;
    const avgPerDay = days > 0 ? Math.round(totalSales / days) : 0;
    const avgOrderValue = validCount > 0 ? Math.round(totalSales / validCount) : 0;
    const avgCompletionSec =
      durationsSec.length > 0
        ? durationsSec.reduce((s, v) => s + v, 0) / durationsSec.length
        : null;
    const minCompletionSec = durationsSec.length > 0 ? Math.min(...durationsSec) : null;
    const maxCompletionSec = durationsSec.length > 0 ? Math.max(...durationsSec) : null;

    return {
      totalSales,
      validCount,
      totalItemsCount,
      dailyArr,
      hourlyArr,
      maxDaily,
      maxHourlySales,
      rankingArr,
      days,
      avgPerDay,
      avgOrderValue,
      avgCompletionSec,
      minCompletionSec,
      maxCompletionSec,
      measuredCount: durationsSec.length,
      overThresholdCount,
    };
  }, [orders, validOrders, resolveOrderItems, overThresholdMin]);

  const categories = useMemo(() => {
    const set = new Set<string>(["ALL"]);
    agg?.rankingArr.forEach((p) => set.add(p.category));
    return Array.from(set);
  }, [agg]);

  const filteredProducts = useMemo(() => {
    if (!agg) return [];
    return selectedCategory === "ALL"
      ? agg.rankingArr
      : agg.rankingArr.filter((p) => p.category === selectedCategory);
  }, [agg, selectedCategory]);

  const displayedProducts = useMemo(
    () => (showAllProducts ? filteredProducts : filteredProducts.slice(0, 10)),
    [filteredProducts, showAllProducts]
  );

  const suffix = `${from}_${to}${storeLabel ? `_${storeLabel}` : ""}`;

  const handleExportDailyCSV = () => {
    if (!agg || agg.dailyArr.length === 0) {
      showError("エクスポートするデータがありません。");
      return;
    }
    const headers = ["営業日", "注文数", "提供点数", "売上(円)", "平均完了時間(秒)", "平均完了時間"];
    const rows: (string | number)[][] = agg.dailyArr.map((d) => [
      d.date,
      d.count,
      d.items,
      d.sales,
      d.avgSec !== null ? Math.round(d.avgSec) : "",
      formatDurationSec(d.avgSec),
    ]);
    rows.push([
      "合計",
      agg.validCount,
      agg.totalItemsCount,
      agg.totalSales,
      agg.avgCompletionSec !== null ? Math.round(agg.avgCompletionSec) : "",
      formatDurationSec(agg.avgCompletionSec),
    ]);
    downloadCsv(`期間集計_日別_${suffix}.csv`, headers, rows);
  };

  const handleExportHourlyCSV = () => {
    if (!agg || agg.hourlyArr.length === 0) {
      showError("エクスポートするデータがありません。");
      return;
    }
    const headers = ["時間帯", "注文数", "提供点数", "売上(円)", "平均完了時間(秒)", "平均完了時間"];
    const rows: (string | number)[][] = agg.hourlyArr.map((h) => [
      `${h.label}台`,
      h.orders,
      h.items,
      h.sales,
      h.avgSec !== null ? Math.round(h.avgSec) : "",
      formatDurationSec(h.avgSec),
    ]);
    downloadCsv(`期間集計_時間帯別_${suffix}.csv`, headers, rows);
  };

  const handleExportProductsCSV = () => {
    if (!agg || agg.rankingArr.length === 0) {
      showError("エクスポートするデータがありません。");
      return;
    }
    const headers = [
      "順位",
      "商品名",
      "温度",
      "カテゴリ",
      "数量",
      "うちセット内訳分",
      "売上概算(円)",
      "集計モード",
    ];
    const rows: (string | number)[][] = agg.rankingArr.map((p, idx) => [
      idx + 1,
      p.name,
      p.temperature || "-",
      p.category,
      p.quantity,
      p.fromSetCount,
      p.sales,
      expandSetItems ? "セット内訳展開" : "メニュー単位",
    ]);
    downloadCsv(`期間集計_商品別_${suffix}.csv`, headers, rows);
  };

  const handleExportDetailedCSV = () => {
    if (validOrders.length === 0) {
      showError("エクスポートするデータがありません。");
      return;
    }
    const storeNameMap = new Map(stores.map((s) => [s.id, s.name]));
    const headers = [
      "営業日",
      "店舗",
      "注文番号",
      "整理番号",
      "受注時刻",
      "提供時刻",
      "完了時間(秒)",
      "レジ手渡し",
      "商品名",
      "温度",
      "カテゴリ",
      "数量",
      "小計(円)",
      "親セット名",
    ];
    const rows: (string | number)[][] = [];

    for (const o of validOrders) {
      const createdMs = toMillis(o.createdAt);
      const completedMs = toMillis(o.completedAt);
      const startTime = createdMs
        ? new Date(createdMs).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
        : "";
      const endTime = completedMs
        ? new Date(completedMs).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
        : "";
      const diffSec =
        !o.handedAtRegister && createdMs !== null && completedMs !== null && completedMs >= createdMs
          ? Math.round((completedMs - createdMs) / 1000)
          : "";
      const sId = orderStoreId(o);
      const sName = storeNameMap.get(sId) ?? (sId === MAIN_STORE_ID ? "メイン" : sId);

      for (const u of resolveOrderItems(o)) {
        rows.push([
          o.date,
          sName,
          o.orderNumber ?? "",
          o.ticketNumber ?? "",
          startTime,
          endTime,
          diffSec,
          o.handedAtRegister ? "はい" : "",
          u.name,
          u.temperature || "-",
          u.category,
          u.quantity,
          u.sales,
          u.fromSet ?? "",
        ]);
      }
    }

    downloadCsv(`期間集計_注文明細_${suffix}.csv`, headers, rows);
  };

  const Stat = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
    <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-4">
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-stone-400 mb-1.5">{label}</div>
      <div className="text-xl sm:text-2xl font-semibold tnum text-stone-900">{value}</div>
      {sub && <div className="text-[11px] text-stone-400 mt-1 tnum">{sub}</div>}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* 期間選択 & オプション */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-5 space-y-4">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-stone-400 flex items-center gap-1.5">
          期間を指定して集計
          <InfoTip
            text="開始日と終了日を選んで「集計する」を押すと、その期間の売上・時間帯ピーク・平均完了時間・人気商品をまとめて表示します。"
            align="left"
          />
        </h3>

        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1">
            <label className="block text-xs text-stone-400 font-medium mb-1.5">開始日</label>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-full border border-stone-300 rounded-md px-2.5 py-2 text-stone-800 bg-white font-medium tnum focus:outline-none focus:border-[#8a7390] focus:ring-2 focus:ring-[#8a7390]/15"
            />
          </div>
          <div className="flex-1">
            <label className="block text-xs text-stone-400 font-medium mb-1.5">終了日</label>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-full border border-stone-300 rounded-md px-2.5 py-2 text-stone-800 bg-white font-medium tnum focus:outline-none focus:border-[#8a7390] focus:ring-2 focus:ring-[#8a7390]/15"
            />
          </div>
          {stores.length > 1 && (
            <div className="flex-1">
              <label className="block text-xs text-stone-400 font-medium mb-1.5">店舗</label>
              <select
                value={storeFilter}
                onChange={(e) => setStoreFilter(e.target.value)}
                className="w-full border border-stone-300 rounded-md px-2.5 py-2 text-stone-800 bg-white font-medium focus:outline-none focus:border-[#8a7390] focus:ring-2 focus:ring-[#8a7390]/15"
              >
                <option value="all">全店舗の合計</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button
            onClick={fetchRange}
            disabled={loading}
            className="px-6 py-2.5 bg-stone-900 hover:bg-stone-800 text-white font-medium tracking-wide rounded-lg transition-colors active:scale-[0.99] disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? "集計中…" : "集計する"}
          </button>
        </div>

        {/* セット内訳展開トグル & 超過時間基準 */}
        <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={expandSetItems}
              onChange={(e) => setExpandSetItems(e.target.checked)}
              className="w-4 h-4 accent-[#8a7390] rounded cursor-pointer"
            />
            <span className="text-xs font-semibold text-stone-700">
              セット商品の内訳を構成アイテム（飲み比べ各豆・フード等）に展開して集計
            </span>
          </label>

          <div className="flex items-center gap-2 bg-stone-50 px-3 py-1.5 rounded-lg border border-stone-200">
            <span className="text-xs font-semibold text-stone-600">超過判定ライン:</span>
            <input
              type="number"
              min={1}
              max={120}
              value={overThresholdMin}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 1) setOverThresholdMin(Math.floor(v));
              }}
              className="w-16 px-2 py-0.5 text-xs font-mono font-bold text-right border border-stone-300 rounded bg-white tnum focus:outline-none focus:border-[#8a7390]"
            />
            <span className="text-xs text-stone-500">分以上</span>
          </div>
        </div>
      </div>

      {orders === null ? (
        <div className="text-center py-16 bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] text-stone-400 text-sm">
          期間を選んで「集計する」を押してください。
        </div>
      ) : !agg || agg.dailyArr.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] text-stone-400 text-sm">
          この期間のデータはありません。
        </div>
      ) : (
        <>
          {/* サマリー KPI（6枚） */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <Stat
              label="期間総売上"
              value={`¥${agg.totalSales.toLocaleString()}`}
              sub={`客単価 ¥${agg.avgOrderValue.toLocaleString()}`}
            />
            <Stat
              label="総注文数"
              value={`${agg.validCount}件`}
              sub={`総提供 ${agg.totalItemsCount}点`}
            />
            <Stat label="営業日数" value={`${agg.days}日`} />
            <Stat label="1日平均売上" value={`¥${agg.avgPerDay.toLocaleString()}`} />
            <Stat
              label="平均完了時間"
              value={formatDurationSec(agg.avgCompletionSec)}
              sub={
                agg.measuredCount > 0
                  ? `最短 ${formatDurationSec(agg.minCompletionSec)} / 最長 ${formatDurationSec(agg.maxCompletionSec)}`
                  : "計測対象なし"
              }
            />
            <Stat
              label={`${overThresholdMin}分超過注文`}
              value={`${agg.overThresholdCount}件`}
              sub={
                agg.measuredCount > 0
                  ? `計測${agg.measuredCount}件中 (${Math.round((agg.overThresholdCount / agg.measuredCount) * 100)}%)`
                  : "-"
              }
            />
          </div>

          {/* CSVエクスポートバー */}
          <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-stone-400 flex items-center gap-1.5">
              CSVエクスポート
              <InfoTip
                text="用途別に4種類のCSVファイルを書き出せます（Excel文字化け防止のBOM付きUTF-8）。"
                align="left"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleExportDailyCSV}
                className="text-xs bg-stone-900 hover:bg-stone-800 text-white font-medium py-1.5 px-3 rounded-md transition-colors"
              >
                日別集計 CSV
              </button>
              <button
                onClick={handleExportHourlyCSV}
                className="text-xs bg-white hover:bg-stone-50 text-stone-700 border border-stone-300 font-medium py-1.5 px-3 rounded-md transition-colors"
              >
                時間帯別 CSV
              </button>
              <button
                onClick={handleExportProductsCSV}
                className="text-xs bg-white hover:bg-stone-50 text-stone-700 border border-stone-300 font-medium py-1.5 px-3 rounded-md transition-colors"
              >
                商品別 CSV
              </button>
              <button
                onClick={handleExportDetailedCSV}
                className="text-xs bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-semibold py-1.5 px-3 rounded-md transition-colors"
              >
                全注文明細 CSV
              </button>
            </div>
          </div>

          {/* 時間帯別 売上・杯数・完了時間 */}
          <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-stone-400 flex items-center gap-1.5">
                時間帯別 売上・杯数・平均完了時間
                <InfoTip
                  text="期間全体を1時間単位で合算したピーク分析です。混雑時間帯や提供スピードの低下時間帯を把握できます。"
                  align="left"
                />
              </h3>
            </div>
            {agg.hourlyArr.length === 0 ? (
              <p className="text-stone-400 text-sm text-center py-8">データがありません</p>
            ) : (
              <div className="space-y-2.5">
                {agg.hourlyArr.map((h) => {
                  const pct = Math.max(2, Math.round((h.sales / agg.maxHourlySales) * 100));
                  return (
                    <div key={h.hour} className="grid grid-cols-12 items-center gap-2 text-xs">
                      <div className="col-span-2 sm:col-span-1 font-mono font-semibold text-stone-600 tnum">
                        {h.label}
                      </div>
                      <div className="col-span-5 sm:col-span-6">
                        <div className="w-full bg-stone-100 rounded-full h-3.5 overflow-hidden">
                          <div
                            className="bg-[#8a7390] h-full rounded-full transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <div className="col-span-5 sm:col-span-5 flex items-center justify-end gap-2.5 text-right tnum">
                        <span className="font-mono font-semibold text-stone-900">
                          ¥{h.sales.toLocaleString()}
                        </span>
                        <span className="text-stone-400 font-mono">
                          {h.orders}件/{h.items}点
                        </span>
                        <span className="hidden sm:inline-block text-stone-600 font-mono w-16">
                          {formatDurationSec(h.avgSec)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 日次売上推移 */}
          <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-stone-400 mb-2">
              日次売上推移
            </h3>
            <div className="mt-4">
              <div className="flex gap-2">
                <div className="flex flex-col justify-between h-48 text-[9px] text-stone-300 font-mono tnum text-right shrink-0 w-14 leading-none">
                  <span>¥{agg.maxDaily.toLocaleString()}</span>
                  <span>¥{Math.round(agg.maxDaily / 2).toLocaleString()}</span>
                  <span>¥0</span>
                </div>
                <div className="relative flex-1 h-48">
                  <div className="absolute inset-0 flex flex-col justify-between pointer-events-none">
                    <div className="border-t border-stone-100"></div>
                    <div className="border-t border-stone-100"></div>
                    <div className="border-t border-stone-200"></div>
                  </div>
                  <div className="relative h-full flex items-end gap-2 sm:gap-3">
                    {agg.dailyArr.map((d) => {
                      const heightPercent = (d.sales / agg.maxDaily) * 100;
                      const md = d.date.slice(5);
                      return (
                        <div
                          key={d.date}
                          className="flex flex-col items-center flex-1 min-w-[28px] h-full justify-end group"
                        >
                          <div
                            className="w-full bg-stone-200 group-hover:bg-[#8a7390] transition-colors rounded-t-[3px] min-h-[2px]"
                            style={{ height: `${heightPercent}%` }}
                            title={`${md} ・ ¥${d.sales.toLocaleString()}`}
                          ></div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="flex gap-2 mt-1">
                <div className="w-14 shrink-0"></div>
                <div className="flex-1 flex gap-2 sm:gap-3">
                  {agg.dailyArr.map((d) => (
                    <span
                      key={d.date}
                      className="flex-1 min-w-[28px] text-center text-[10px] text-stone-400 font-mono tnum"
                    >
                      {d.date.slice(5)}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 日次明細テーブル */}
          <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] overflow-x-auto">
            <div className="px-5 py-4 border-b border-stone-200 flex justify-between items-center">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-stone-400">
                日次明細
              </h3>
            </div>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-stone-400 border-b border-stone-200">
                  <th className="px-5 py-2.5 font-semibold">営業日</th>
                  <th className="px-3 py-2.5 font-semibold text-right">注文数</th>
                  <th className="px-3 py-2.5 font-semibold text-right">提供点数</th>
                  <th className="px-3 py-2.5 font-semibold text-right">平均完了時間</th>
                  <th className="px-5 py-2.5 font-semibold text-right">売上</th>
                </tr>
              </thead>
              <tbody>
                {agg.dailyArr.map((d) => (
                  <tr key={d.date} className="border-b border-stone-100 last:border-0 hover:bg-stone-50/50">
                    <td className="px-5 py-2.5 font-mono font-medium text-stone-700 tnum">{d.date}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-stone-500 tnum">{d.count}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-stone-500 tnum">{d.items}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-stone-600 tnum">
                      {formatDurationSec(d.avgSec)}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono font-semibold text-stone-900 tnum">
                      ¥{d.sales.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 期間人気商品ランキング */}
          <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-stone-400">
                  期間の人気商品ランキング
                </h3>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  {expandSetItems
                    ? "セット商品の構成アイテムを個別商品に合算表示中"
                    : "注文されたメニュー単位で集計中"}
                </p>
              </div>

              {categories.length > 2 && (
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-2.5 py-1 text-xs rounded-full font-medium transition-colors ${
                        selectedCategory === cat
                          ? "bg-stone-900 text-white"
                          : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                      }`}
                    >
                      {cat === "ALL" ? "すべて" : cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {displayedProducts.length === 0 ? (
              <p className="text-stone-400 text-sm text-center py-8">データがありません</p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
                  {displayedProducts.map((p, index) => (
                    <div
                      key={p.key}
                      className="flex justify-between items-center py-2 border-b border-stone-100 gap-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-5 text-center text-xs font-semibold tnum shrink-0 ${
                            index < 3 ? "text-[#8a7390]" : "text-stone-300"
                          }`}
                        >
                          {index + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm text-stone-700 truncate">{p.name}</span>
                            {p.temperature && (
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 ${
                                  p.temperature === "Hot"
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-sky-100 text-sky-800"
                                }`}
                              >
                                {p.temperature === "Hot" ? "HOT" : "ICE"}
                              </span>
                            )}
                          </div>
                          {expandSetItems && p.fromSetCount > 0 && (
                            <div className="text-[10px] text-amber-700">
                              うちセット内訳分: {p.fromSetCount}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0 tnum">
                        <span className="text-sm font-mono font-semibold text-stone-900">
                          {p.quantity}
                        </span>
                        <span className="text-xs text-stone-400 ml-2 font-mono">
                          ¥{p.sales.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {filteredProducts.length > 10 && (
                  <div className="mt-4 text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllProducts((v) => !v)}
                      className="text-xs font-semibold text-stone-600 hover:text-stone-900 border border-stone-200 bg-stone-50 hover:bg-stone-100 px-4 py-1.5 rounded-lg transition-colors"
                    >
                      {showAllProducts
                        ? "上位10件のみ表示に戻す ▲"
                        : `すべての商品を表示する（全${filteredProducts.length}件） ▼`}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}