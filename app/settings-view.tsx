"use client";

import { useState, useRef } from "react";
import { MenuItem, CatDef } from "../lib/types";
import { parseToNumber } from "../lib/utils";
import { mutateMenu } from "../lib/menu";
import { useToast } from "../lib/toast";
import { InfoTip } from "../lib/info";
import { StoreDef, MAIN_STORE_ID, mutateStores } from "../lib/stores";

function resolvePrice(price: number, hotPrice?: number, icePrice?: number): number {
  if (price > 0) return price;
  if (hotPrice != null && hotPrice > 0) return hotPrice;
  if (icePrice != null && icePrice > 0) return icePrice;
  return price;
}

function useJapaneseInput(setValue: (v: string) => void) {
  const composing = useRef(false);
  return {
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValue(e.target.value),
    onCompositionStart: () => { composing.current = true; },
    onCompositionEnd: (e: React.CompositionEvent<HTMLInputElement>) => {
      composing.current = false;
      setValue(e.currentTarget.value);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && composing.current) e.preventDefault();
    },
  };
}

const PriceInput = ({ label, placeholder, value, onChange, color }: {
  label: string; placeholder: string; value: string;
  onChange: (v: string) => void; color?: "red" | "blue";
}) => (
  <div className="flex items-center gap-1">
    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
      color === "red" ? "bg-red-100 text-red-700" : color === "blue" ? "bg-blue-100 text-blue-700" : "bg-stone-100 text-stone-500"
    }`}>{label}</span>
    <div className="flex items-center bg-white border border-stone-300 rounded-md focus-within:border-[#a8823f] overflow-hidden">
      <span className="px-1.5 text-stone-400 text-xs font-mono border-r border-stone-200 bg-stone-50">¥</span>
      <input type="number" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)}
        className="w-20 px-2 py-1.5 focus:outline-none text-sm font-mono tnum" />
    </div>
  </div>
);

const StockInput = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <div className="flex items-center gap-1">
    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 bg-amber-100 text-amber-700">在庫</span>
    <input
      type="number"
      min={0}
      placeholder="空欄=管理しない"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-28 px-2 py-1.5 bg-white border border-stone-300 rounded-md focus:border-[#a8823f] focus:outline-none text-sm font-mono tnum"
    />
  </div>
);

const Chevron = ({ up = false }: { up?: boolean }) => (
  <svg viewBox="0 0 12 12" className={`w-3 h-3 ${up ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.5 4.5L6 8l3.5-3.5" />
  </svg>
);

function SetConfigPanel({
  isSet,
  onToggleSet,
  cupsPerBean,
  onChangeCups,
  selectedBeanIds,
  onToggleBeanId,
  candidateItems,
}: {
  isSet: boolean;
  onToggleSet: (v: boolean) => void;
  cupsPerBean: string;
  onChangeCups: (v: string) => void;
  selectedBeanIds: string[];
  onToggleBeanId: (id: string) => void;
  candidateItems: MenuItem[];
}) {
  return (
    <div className="bg-white border border-stone-200 rounded-lg p-3 space-y-2.5">
      <label className="flex items-center justify-between cursor-pointer">
        <div>
          <span className="text-xs font-bold text-stone-800">セット商品として設定（飲み比べセット等）</span>
          <p className="text-[11px] text-stone-400">
            オンにすると、バリスタ画面で指定した豆（通常豆・セット専用豆）の必要杯数に自動合算されます。
          </p>
        </div>
        <input
          type="checkbox"
          checked={isSet}
          onChange={(e) => onToggleSet(e.target.checked)}
          className="w-4 h-4 accent-[#a8823f] cursor-pointer shrink-0"
        />
      </label>

      {isSet && (
        <div className="pt-2.5 border-t border-stone-100 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-stone-700">1セットあたりの各豆の消費杯数:</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min="0"
                placeholder="例: 0.5"
                value={cupsPerBean}
                onChange={(e) => onChangeCups(e.target.value)}
                className="w-20 px-2 py-1 border border-stone-300 rounded text-sm font-mono tnum focus:border-[#a8823f] focus:outline-none"
              />
              <span className="text-xs text-stone-500">杯 / 1豆</span>
            </div>
            <div className="flex gap-1">
              {["0.5", "1", "0"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onChangeCups(preset)}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded border ${
                    cupsPerBean === preset
                      ? "bg-stone-800 text-white border-stone-800"
                      : "bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100"
                  }`}
                >
                  {preset}杯
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold text-stone-700 mb-1.5">
              合算先の豆（複数選択可・{selectedBeanIds.length}件選択中）:
            </div>
            {candidateItems.length === 0 ? (
              <p className="text-xs text-stone-400">
                選択できる豆がありません。先に同カテゴリで単品商品または「セット専用豆」を登録してください。
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {candidateItems.map((bean) => {
                  const checked = selectedBeanIds.includes(bean.id);
                  return (
                    <button
                      key={bean.id}
                      type="button"
                      onClick={() => onToggleBeanId(bean.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors flex items-center gap-1 ${
                        checked
                          ? "bg-[#a8823f]/15 border-[#a8823f] text-stone-900 font-semibold"
                          : "bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100"
                      }`}
                    >
                      <span>{checked ? "✓ " : ""}{bean.name}</span>
                      {bean.hideInRegister && (
                        <span className="text-[9px] px-1 py-0.2 rounded bg-purple-100 text-purple-700 font-bold">
                          セット専用
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function SettingsView({
  menuKey,
  stores,
  storeId,
  onChangeStore,
  menuItems,
  categories,
  useTicket,
  showAvgTime,
}: {
  menuKey: string;
  stores: StoreDef[];
  storeId: string;
  onChangeStore: (id: string) => void;
  menuItems: MenuItem[];
  categories: CatDef[];
  useTicket: boolean;
  showAvgTime: boolean;
}) {
  const { showError, showToast } = useToast();
  const [isSaving, setIsSaving] = useState(false);

  // 通常メニュー追加フォーム
  const [newItemName, setNewItemName] = useState("");
  const [newItemPrice, setNewItemPrice] = useState("");
  const [newItemCategory, setNewItemCategory] = useState("");
  const [newItemHotPrice, setNewItemHotPrice] = useState("");
  const [newItemIcePrice, setNewItemIcePrice] = useState("");
  const [newItemStock, setNewItemStock] = useState("");
  const [newItemIsSet, setNewItemIsSet] = useState(false);
  const [newItemSetCups, setNewItemSetCups] = useState("0.5");
  const [newItemSetBeanIds, setNewItemSetBeanIds] = useState<string[]>([]);

  // セット専用豆（レジ非表示）追加フォーム
  const [newSetBeanName, setNewSetBeanName] = useState("");
  const [newSetBeanCat, setNewSetBeanCat] = useState("");

  // メニュー行のインライン編集
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editHotPrice, setEditHotPrice] = useState("");
  const [editIcePrice, setEditIcePrice] = useState("");
  const [editStock, setEditStock] = useState("");
  const [editIsSet, setEditIsSet] = useState(false);
  const [editSetCups, setEditSetCups] = useState("0.5");
  const [editSetBeanIds, setEditSetBeanIds] = useState<string[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // カテゴリ
  const [newCatName, setNewCatName] = useState("");
  const [newCatTemp, setNewCatTemp] = useState(true);
  const [editCatId, setEditCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState("");
  const [confirmDelCatId, setConfirmDelCatId] = useState<string | null>(null);

  // 店舗
  const [newStoreName, setNewStoreName] = useState("");
  const [editStoreId, setEditStoreId] = useState<string | null>(null);
  const [editStoreName, setEditStoreName] = useState("");
  const [confirmDelStoreId, setConfirmDelStoreId] = useState<string | null>(null);

  const itemCat = categories.some((c) => c.name === newItemCategory) ? newItemCategory : categories[0]?.name ?? "";
  const setBeanCat = categories.some((c) => c.name === newSetBeanCat)
    ? newSetBeanCat
    : categories.find((c) => c.name.includes("ドリップ"))?.name ?? categories[0]?.name ?? "";

  const newItemNameInput = useJapaneseInput(setNewItemName);
  const newSetBeanNameInput = useJapaneseInput(setNewSetBeanName);
  const newCatNameInput = useJapaneseInput(setNewCatName);
  const editNameInput = useJapaneseInput(setEditName);
  const editCatNameInput = useJapaneseInput(setEditCatName);
  const newStoreNameInput = useJapaneseInput(setNewStoreName);
  const editStoreNameInput = useJapaneseInput(setEditStoreName);

  const run = async (fn: () => Promise<void>) => {
    setIsSaving(true);
    try {
      await fn();
    } catch (e) {
      console.error("保存エラー:", e);
      showError("設定の保存に失敗しました。");
    } finally {
      setIsSaving(false);
    }
  };

  // ---- 通常メニュー追加 ----
  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemName.trim() || !itemCat) return;
    const hotPrice = newItemHotPrice ? parseToNumber(newItemHotPrice) : undefined;
    const icePrice = newItemIcePrice ? parseToNumber(newItemIcePrice) : undefined;
    const rawPrice = parseToNumber(newItemPrice);
    if (!hotPrice && !icePrice && rawPrice <= 0) {
      showError("通常価格、またはHOT/ICEいずれかの価格を入力してください。");
      return;
    }
    if (newItemIsSet && newItemSetBeanIds.length === 0) {
      showError("セット商品の合算先となる豆を1つ以上選択してください。");
      return;
    }
    const price = resolvePrice(rawPrice, hotPrice, icePrice);
    const stock = newItemStock.trim() ? parseToNumber(newItemStock) : undefined;
    const parsedSetCups = Number(newItemSetCups);
    run(() =>
      mutateMenu(menuKey, {
        type: "add",
        item: {
          id: Date.now().toString(),
          name: newItemName.trim(),
          price,
          category: itemCat,
          soldOut: false,
          hotPrice,
          icePrice,
          stock,
          ...(newItemIsSet && {
            isSet: true,
            setCupsPerBean: Number.isFinite(parsedSetCups) && parsedSetCups >= 0 ? parsedSetCups : 0,
            setBeanIds: newItemSetBeanIds,
          }),
        },
      })
    );
    setNewItemName("");
    setNewItemPrice("");
    setNewItemHotPrice("");
    setNewItemIcePrice("");
    setNewItemStock("");
    setNewItemIsSet(false);
    setNewItemSetCups("0.5");
    setNewItemSetBeanIds([]);
  };

  // ---- セット専用豆（レジ非表示）追加 ----
  const handleAddSetBean = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSetBeanName.trim() || !setBeanCat) return;
    run(async () => {
      await mutateMenu(menuKey, {
        type: "add",
        item: {
          id: `setbean_${Date.now()}`,
          name: newSetBeanName.trim(),
          price: 0,
          category: setBeanCat,
          soldOut: false,
          hideInRegister: true,
        },
      });
      showToast(`セット専用豆「${newSetBeanName.trim()}」を追加しました（レジには表示されません）`);
    });
    setNewSetBeanName("");
  };

  const startEdit = (item: MenuItem) => {
    setEditId(item.id);
    setEditName(item.name);
    setEditPrice(item.hotPrice != null || item.icePrice != null ? "" : String(item.price));
    setEditHotPrice(item.hotPrice != null ? String(item.hotPrice) : "");
    setEditIcePrice(item.icePrice != null ? String(item.icePrice) : "");
    setEditStock(item.stock != null ? String(item.stock) : "");
    setEditIsSet(Boolean(item.isSet));
    setEditSetCups(item.setCupsPerBean != null ? String(item.setCupsPerBean) : "0.5");
    setEditSetBeanIds(item.setBeanIds ?? []);
    setConfirmDeleteId(null);
  };

  const saveEdit = (item: MenuItem) => {
    const rawPrice = parseToNumber(editPrice);
    const hotPrice = editHotPrice ? parseToNumber(editHotPrice) : undefined;
    const icePrice = editIcePrice ? parseToNumber(editIcePrice) : undefined;
    const stock = editStock.trim() ? parseToNumber(editStock) : undefined;
    if (!editName.trim()) {
      showError("商品名を入力してください。");
      return;
    }
    if (!item.hideInRegister && !hotPrice && !icePrice && rawPrice <= 0) {
      showError("通常価格、またはHOT/ICEいずれかの価格を入力してください。");
      return;
    }
    if (editIsSet && editSetBeanIds.length === 0) {
      showError("セット商品の合算先となる豆を1つ以上選択してください。");
      return;
    }
    const price = item.hideInRegister ? 0 : resolvePrice(rawPrice, hotPrice, icePrice);
    const parsedSetCups = Number(editSetCups);
    run(() =>
      mutateMenu(menuKey, {
        type: "editItem",
        id: item.id,
        name: editName.trim(),
        price,
        hotPrice,
        icePrice,
        stock,
        hideInRegister: item.hideInRegister,
        isSet: editIsSet,
        setCupsPerBean: editIsSet ? (Number.isFinite(parsedSetCups) && parsedSetCups >= 0 ? parsedSetCups : 0) : undefined,
        setBeanIds: editIsSet ? editSetBeanIds : undefined,
      })
    );
    setEditId(null);
  };

  // ---- カテゴリ ----
  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCatName.trim();
    if (!name) return;
    if (categories.some((c) => c.name === name)) {
      showError("同じ名前のカテゴリが既にあります。");
      return;
    }
    run(() => mutateMenu(menuKey, { type: "addCategory", cat: { id: `cat${Date.now()}`, name, hasTemp: newCatTemp } }));
    setNewCatName("");
  };
  const saveCatName = (id: string) => {
    const name = editCatName.trim();
    if (!name) return;
    run(() => mutateMenu(menuKey, { type: "renameCategory", id, name }));
    setEditCatId(null);
  };

  // ---- 店舗 ----
  const handleAddStore = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newStoreName.trim();
    if (!name) return;
    if (stores.some((st) => st.name === name)) {
      showError("同じ名前の店舗が既にあります。");
      return;
    }
    run(() => mutateStores({ type: "add", name }));
    setNewStoreName("");
  };
  const saveStoreName = (id: string) => {
    const name = editStoreName.trim();
    if (!name) return;
    run(() => mutateStores({ type: "rename", id, name }));
    setEditStoreId(null);
  };

  const currentStoreName = stores.find((st) => st.id === storeId)?.name ?? "メイン";

  // 追加フォームで選択中カテゴリ内の単品＋セット専用豆候補
  const newFormCandidateBeans = menuItems.filter((m) => m.category === itemCat && !m.isSet);

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* 店舗設定 */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-6">
        <h2 className="text-sm font-semibold text-stone-800 mb-1 flex items-center gap-1.5">
          店舗（出店場所）
          <InfoTip text="学祭の「模擬店」と「教室」のように、同じ日に複数の場所で出店するときに使います。メニュー・在庫・注文・整理番号・売上は店舗ごとに別々です。" align="left" />
        </h2>
        <p className="text-xs text-stone-500 mb-4">
          この端末で操作中：<span className="font-semibold text-stone-800">{currentStoreName}</span>
        </p>

        <form onSubmit={handleAddStore} className="flex flex-col sm:flex-row gap-2.5 mb-5 bg-stone-50 p-3.5 rounded-lg border border-stone-200">
          <input
            type="text"
            placeholder="新しい店舗名（例：教室）"
            value={newStoreName}
            {...newStoreNameInput}
            className="flex-1 px-2.5 py-2 border border-stone-300 rounded-md focus:border-[#a8823f] focus:outline-none text-sm"
          />
          <button type="submit" disabled={isSaving || !newStoreName.trim()} className="bg-stone-900 hover:bg-stone-800 text-white font-medium px-5 py-2 rounded-lg text-sm whitespace-nowrap shrink-0 transition-colors disabled:bg-stone-200 disabled:text-stone-400">
            店舗追加
          </button>
        </form>

        <div className="grid grid-cols-1 gap-1.5">
          {stores.map((st) => (
            <div key={st.id} className={`flex justify-between items-center px-3.5 py-2.5 border rounded-lg gap-2 ${st.id === storeId ? "border-[#a8823f] bg-[#a8823f]/5" : "border-stone-200"}`}>
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {editStoreId === st.id ? (
                  <input
                    value={editStoreName}
                    {...editStoreNameInput}
                    onKeyDown={(e) => e.key === "Enter" && saveStoreName(st.id)}
                    autoFocus
                    className="flex-1 min-w-0 px-2 py-1 border border-stone-300 rounded text-sm focus:border-[#a8823f] focus:outline-none"
                  />
                ) : (
                  <span className="text-sm font-medium text-stone-800 truncate">{st.name}</span>
                )}
                {st.id === storeId && editStoreId !== st.id && <span className="text-[10px] font-semibold text-[#a8823f] shrink-0">操作中</span>}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {editStoreId === st.id ? (
                  <>
                    <button onClick={() => saveStoreName(st.id)} disabled={isSaving} className="bg-stone-900 text-white font-medium text-[10px] px-2.5 py-1 rounded hover:bg-stone-800 disabled:opacity-50">保存</button>
                    <button onClick={() => setEditStoreId(null)} className="bg-white text-stone-500 border border-stone-200 font-medium text-[10px] px-2.5 py-1 rounded hover:bg-stone-50">取消</button>
                  </>
                ) : confirmDelStoreId === st.id ? (
                  <>
                    <button onClick={() => { run(() => mutateStores({ type: "delete", id: st.id })); setConfirmDelStoreId(null); }} disabled={isSaving} className="bg-red-600 text-white font-medium text-[10px] px-2 py-1 rounded hover:bg-red-700 disabled:opacity-40">削除</button>
                    <button onClick={() => setConfirmDelStoreId(null)} className="bg-white text-stone-500 border border-stone-200 font-medium text-[10px] px-2 py-1 rounded hover:bg-stone-50">戻る</button>
                  </>
                ) : (
                  <>
                    {st.id !== storeId && <button onClick={() => onChangeStore(st.id)} className="text-[#a8823f] hover:text-[#8a6a30] text-xs font-semibold">この店舗にする</button>}
                    <button onClick={() => { setEditStoreId(st.id); setEditStoreName(st.name); }} className="text-stone-400 hover:text-stone-700 text-xs font-medium">改名</button>
                    {st.id !== MAIN_STORE_ID && <button onClick={() => setConfirmDelStoreId(st.id)} className="text-stone-400 hover:text-red-600 text-xs font-medium">削除</button>}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* トグル系 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-5 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-800 flex items-center gap-1.5">
              整理番号システム
              <InfoTip text="オンにすると、レジで注文ごとに整理番号を入力・発行できます。" align="left" />
            </h2>
            <p className="text-xs text-stone-500 mt-1">注文ごとに整理番号を発行。</p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" checked={useTicket} onChange={(e) => run(() => mutateMenu(menuKey, { type: "toggleTicket", value: e.target.checked }))} className="sr-only peer" disabled={isSaving} />
            <div className="w-12 h-6.5 bg-stone-200 rounded-full peer peer-checked:bg-[#a8823f] peer-checked:after:translate-x-[22px] after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all after:shadow-sm"></div>
          </label>
        </div>

        <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-5 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-800 flex items-center gap-1.5">
              平均提供時間を表示
              <InfoTip text="オンにすると、レジ画面の上部に「直近30分の平均提供時間」が表示されます。" align="left" />
            </h2>
            <p className="text-xs text-stone-500 mt-1">本日の受注〜提供の平均をレジに表示。</p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input type="checkbox" checked={showAvgTime} onChange={(e) => run(() => mutateMenu(menuKey, { type: "toggleAvgTime", value: e.target.checked }))} className="sr-only peer" disabled={isSaving} />
            <div className="w-12 h-6.5 bg-stone-200 rounded-full peer peer-checked:bg-[#a8823f] peer-checked:after:translate-x-[22px] after:content-[''] after:absolute after:top-[3px] after:left-[3px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all after:shadow-sm"></div>
          </label>
        </div>
      </div>

      {/* カテゴリ設定 */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-6">
        <h2 className="text-sm font-semibold text-stone-800 mb-1 flex items-center gap-1.5">
          カテゴリ設定
          <InfoTip text="「HOT / ICE」をオンにしたカテゴリの商品は、レジで温度を選べます。既存の「ドリンク」を「ドリップ」に改名すると、登録済み商品の紐づけを保ったまま移行できます。" align="left" />
        </h2>
        <p className="text-xs text-stone-500 mb-4">
          「ドリップ」「アレンジドリンク」など、温度選択が必要なカテゴリは右側の「HOT / ICE」をオンにしてください。
        </p>

        <form onSubmit={handleAddCategory} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 mb-5 bg-stone-50 p-3.5 rounded-lg border border-stone-200">
          <input
            type="text"
            placeholder="新しいカテゴリ名（例：アレンジドリンク）"
            value={newCatName}
            {...newCatNameInput}
            className="flex-1 px-2.5 py-2 border border-stone-300 rounded-md focus:border-[#a8823f] focus:outline-none text-sm bg-white"
          />
          <label className="flex items-center gap-1.5 text-xs font-semibold text-stone-700 px-2 py-1.5 bg-white border border-stone-200 rounded-md cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={newCatTemp}
              onChange={(e) => setNewCatTemp(e.target.checked)}
              className="w-3.5 h-3.5 accent-[#a8823f]"
            />
            <span>HOT / ICE あり</span>
          </label>
          <button type="submit" disabled={isSaving || !newCatName.trim()} className="bg-stone-900 hover:bg-stone-800 text-white font-medium px-5 py-2 rounded-lg text-sm whitespace-nowrap shrink-0 transition-colors disabled:bg-stone-200 disabled:text-stone-400">
            カテゴリ追加
          </button>
        </form>

        <div className="grid grid-cols-1 gap-1.5">
          {categories.map((cat, idx) => (
            <div key={cat.id} className="flex justify-between items-center px-3.5 py-2.5 border border-stone-200 rounded-lg gap-2">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <div className="flex flex-col">
                  <button onClick={() => run(() => mutateMenu(menuKey, { type: "moveCategory", id: cat.id, dir: -1 }))} disabled={isSaving || idx === 0} className="text-stone-400 hover:text-stone-700 disabled:opacity-20 disabled:hover:text-stone-400 h-3 flex items-center"><Chevron up /></button>
                  <button onClick={() => run(() => mutateMenu(menuKey, { type: "moveCategory", id: cat.id, dir: 1 }))} disabled={isSaving || idx === categories.length - 1} className="text-stone-400 hover:text-stone-700 disabled:opacity-20 disabled:hover:text-stone-400 h-3 flex items-center"><Chevron /></button>
                </div>
                {editCatId === cat.id ? (
                  <input
                    value={editCatName}
                    {...editCatNameInput}
                    onKeyDown={(e) => e.key === "Enter" && saveCatName(cat.id)}
                    autoFocus
                    className="flex-1 min-w-0 px-2 py-1 border border-stone-300 rounded text-sm focus:border-[#a8823f] focus:outline-none"
                  />
                ) : (
                  <span className="text-sm font-medium text-stone-800 truncate">{cat.name}</span>
                )}
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => run(() => mutateMenu(menuKey, { type: "toggleCategoryTemp", id: cat.id, hasTemp: !cat.hasTemp }))}
                  className={`text-[10px] font-bold px-2.5 py-1 rounded-full border transition-colors ${
                    cat.hasTemp
                      ? "bg-amber-50 text-amber-800 border-amber-300"
                      : "bg-stone-50 text-stone-400 border-stone-200"
                  }`}
                >
                  {cat.hasTemp ? "HOT/ICE あり" : "温度なし"}
                </button>
                {editCatId === cat.id ? (
                  <>
                    <button onClick={() => saveCatName(cat.id)} disabled={isSaving} className="bg-stone-900 text-white font-medium text-[10px] px-2.5 py-1 rounded hover:bg-stone-800 disabled:opacity-50">保存</button>
                    <button onClick={() => setEditCatId(null)} className="bg-white text-stone-500 border border-stone-200 font-medium text-[10px] px-2.5 py-1 rounded hover:bg-stone-50">取消</button>
                  </>
                ) : confirmDelCatId === cat.id ? (
                  <>
                    <button onClick={() => { run(() => mutateMenu(menuKey, { type: "deleteCategory", id: cat.id })); setConfirmDelCatId(null); }} disabled={isSaving || categories.length <= 1} className="bg-red-600 text-white font-medium text-[10px] px-2 py-1 rounded hover:bg-red-700 disabled:opacity-40">削除</button>
                    <button onClick={() => setConfirmDelCatId(null)} className="bg-white text-stone-500 border border-stone-200 font-medium text-[10px] px-2 py-1 rounded hover:bg-stone-50">戻る</button>
                  </>
                ) : (
                  <>
                    <button onClick={() => { setEditCatId(cat.id); setEditCatName(cat.name); }} className="text-stone-400 hover:text-stone-700 text-xs font-medium">改名</button>
                    <button onClick={() => setConfirmDelCatId(cat.id)} disabled={categories.length <= 1} className="text-stone-400 hover:text-red-600 text-xs font-medium disabled:opacity-30 disabled:hover:text-stone-400">削除</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* メニュー設定 */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-6 space-y-6">
        <div>
          <h2 className="text-sm font-semibold text-stone-800 mb-4 flex items-center gap-1.5">
            メニュー設定（通常商品・セット商品）
            <InfoTip text="レジに表示される商品を追加・編集します。飲み比べセットなどのセット商品は、対象となる豆と1豆あたりの消費杯数（0.5杯など）を設定できます。" align="left" />
          </h2>
          <form onSubmit={handleAddItem} className="flex flex-col gap-3 bg-stone-50 p-3.5 rounded-lg border border-stone-200">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <select
                value={itemCat}
                onChange={(e) => {
                  setNewItemCategory(e.target.value);
                  setNewItemSetBeanIds([]);
                }}
                className="w-full sm:w-1/3 px-2.5 py-2 border border-stone-300 rounded-md focus:border-[#a8823f] focus:outline-none text-sm bg-white font-medium"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>{c.name}</option>
                ))}
              </select>
              <input type="text" placeholder="商品名" value={newItemName} {...newItemNameInput} className="flex-1 px-2.5 py-2 border border-stone-300 rounded-md focus:border-[#a8823f] focus:outline-none text-sm bg-white" />
              <button type="submit" disabled={isSaving || !newItemName.trim() || (!newItemPrice.trim() && !newItemHotPrice.trim() && !newItemIcePrice.trim())} className="bg-stone-900 hover:bg-stone-800 text-white font-medium px-5 py-2 rounded-lg text-sm whitespace-nowrap shrink-0 transition-colors disabled:bg-stone-200 disabled:text-stone-400">
                追加
              </button>
            </div>

            <div className="flex flex-wrap gap-2.5 items-center px-0.5">
              <PriceInput label="通常" placeholder="HOT/ICE なし" value={newItemPrice} onChange={setNewItemPrice} />
              <PriceInput label="HOT" placeholder="HOT価格" value={newItemHotPrice} onChange={setNewItemHotPrice} color="red" />
              <PriceInput label="ICE" placeholder="ICE価格" value={newItemIcePrice} onChange={setNewItemIcePrice} color="blue" />
              <StockInput value={newItemStock} onChange={setNewItemStock} />
            </div>

            <SetConfigPanel
              isSet={newItemIsSet}
              onToggleSet={setNewItemIsSet}
              cupsPerBean={newItemSetCups}
              onChangeCups={setNewItemSetCups}
              selectedBeanIds={newItemSetBeanIds}
              onToggleBeanId={(beanId) =>
                setNewItemSetBeanIds((prev) =>
                  prev.includes(beanId) ? prev.filter((id) => id !== beanId) : [...prev, beanId]
                )
              }
              candidateItems={newFormCandidateBeans}
            />
          </form>
        </div>

        {/* セット専用豆（レジ非表示）追加フォーム */}
        <div className="bg-purple-50/60 border border-purple-200/80 rounded-lg p-3.5">
          <div className="flex items-center gap-1.5 mb-1">
            <span className="text-xs font-bold text-purple-900">セット専用豆を追加（レジには表示されません）</span>
          </div>
          <p className="text-[11px] text-purple-700/80 mb-2.5">
            単品販売しない飲み比べ専用のコーヒー豆を登録できます。登録後、上のセット商品の編集画面で合算先として選択できます。
          </p>
          <form onSubmit={handleAddSetBean} className="flex flex-col sm:flex-row gap-2">
            <select
              value={setBeanCat}
              onChange={(e) => setNewSetBeanCat(e.target.value)}
              className="w-full sm:w-1/3 px-2.5 py-2 border border-purple-200 rounded-md focus:border-purple-500 focus:outline-none text-sm bg-white font-medium"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="豆の名前（例：飲み比べ用 Kenya AA）"
              value={newSetBeanName}
              {...newSetBeanNameInput}
              className="flex-1 px-2.5 py-2 border border-purple-200 rounded-md focus:border-purple-500 focus:outline-none text-sm bg-white"
            />
            <button
              type="submit"
              disabled={isSaving || !newSetBeanName.trim()}
              className="bg-purple-800 hover:bg-purple-900 text-white font-medium px-4 py-2 rounded-lg text-sm whitespace-nowrap shrink-0 transition-colors disabled:bg-stone-200 disabled:text-stone-400"
            >
              専用豆を追加
            </button>
          </form>
        </div>

        {/* 登録済み一覧 */}
        <div className="space-y-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-stone-400">登録メニュー・専用豆（{menuItems.length}）</h3>
          {menuItems.length === 0 ? (
            <p className="text-sm text-stone-400 py-6 text-center border border-dashed border-stone-200 rounded-lg">メニューが登録されていません。</p>
          ) : (
            <div className="grid grid-cols-1 gap-1.5">
              {menuItems.map((item, idx) => {
                const editCandidateBeans = menuItems.filter(
                  (m) => m.category === item.category && !m.isSet && m.id !== item.id
                );
                const resolvedBeanNames = (item.setBeanIds ?? [])
                  .map((id) => menuItems.find((m) => m.id === id)?.name)
                  .filter(Boolean);

                return (
                  <div
                    key={item.id}
                    className={`flex justify-between items-start px-3 py-2.5 border rounded-lg gap-2 ${
                      item.soldOut
                        ? "border-red-200 bg-red-50/50"
                        : item.hideInRegister
                        ? "border-purple-200 bg-purple-50/30"
                        : "border-stone-200 bg-white"
                    }`}
                  >
                    <div className="flex items-start gap-1.5 min-w-0 flex-1">
                      <div className="flex flex-col shrink-0 mt-0.5">
                        <button onClick={() => run(() => mutateMenu(menuKey, { type: "moveItem", id: item.id, dir: -1 }))} disabled={isSaving || idx === 0} className="text-stone-400 hover:text-stone-700 disabled:opacity-20 disabled:hover:text-stone-400 h-3 flex items-center"><Chevron up /></button>
                        <button onClick={() => run(() => mutateMenu(menuKey, { type: "moveItem", id: item.id, dir: 1 }))} disabled={isSaving || idx === menuItems.length - 1} className="text-stone-400 hover:text-stone-700 disabled:opacity-20 disabled:hover:text-stone-400 h-3 flex items-center"><Chevron /></button>
                      </div>
                      <span className="text-[10px] uppercase tracking-wider bg-stone-100 px-2 py-0.5 rounded text-stone-500 font-semibold shrink-0 mt-0.5">{item.category}</span>

                      {editId === item.id ? (
                        <div className="flex flex-col gap-2 min-w-0 flex-1">
                          <input value={editName} {...editNameInput} className="min-w-0 px-2 py-1 border border-stone-300 rounded text-sm focus:border-[#a8823f] focus:outline-none" />
                          {!item.hideInRegister && (
                            <>
                              <div className="flex flex-wrap gap-2 items-center">
                                <PriceInput label="通常" placeholder="HOT/ICEなし" value={editPrice} onChange={setEditPrice} />
                                <PriceInput label="HOT" placeholder="HOT価格" value={editHotPrice} onChange={setEditHotPrice} color="red" />
                                <PriceInput label="ICE" placeholder="ICE価格" value={editIcePrice} onChange={setEditIcePrice} color="blue" />
                                <StockInput value={editStock} onChange={setEditStock} />
                              </div>
                              <SetConfigPanel
                                isSet={editIsSet}
                                onToggleSet={setEditIsSet}
                                cupsPerBean={editSetCups}
                                onChangeCups={setEditSetCups}
                                selectedBeanIds={editSetBeanIds}
                                onToggleBeanId={(beanId) =>
                                  setEditSetBeanIds((prev) =>
                                    prev.includes(beanId) ? prev.filter((b) => b !== beanId) : [...prev, beanId]
                                  )
                                }
                                candidateItems={editCandidateBeans}
                              />
                            </>
                          )}
                        </div>
                      ) : (
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`text-sm font-medium truncate ${item.soldOut ? "text-red-400 line-through" : "text-stone-800"}`}>{item.name}</span>
                            {item.hideInRegister ? (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-800">
                                セット専用（レジ非表示）
                              </span>
                            ) : (
                              <>
                                {item.hotPrice != null && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-100 text-red-700">HOT ¥{item.hotPrice.toLocaleString()}</span>
                                )}
                                {item.icePrice != null && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700">ICE ¥{item.icePrice.toLocaleString()}</span>
                                )}
                                {item.hotPrice == null && item.icePrice == null && (
                                  <span className="text-sm font-mono font-semibold text-stone-500 tnum">¥{item.price.toLocaleString()}</span>
                                )}
                                {item.stock != null && (
                                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full tnum ${item.stock === 0 ? "bg-red-100 text-red-600" : "bg-amber-100 text-amber-700"}`}>在庫 {item.stock}</span>
                                )}
                              </>
                            )}
                            {item.isSet && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                セット（各{item.setCupsPerBean ?? 0}杯）
                              </span>
                            )}
                          </div>
                          {item.isSet && resolvedBeanNames.length > 0 && (
                            <div className="text-[11px] text-stone-400 mt-0.5 truncate">
                              対象豆: {resolvedBeanNames.join(" / ")}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 mt-0.5">
                      {editId === item.id ? (
                        <>
                          <button onClick={() => saveEdit(item)} disabled={isSaving} className="bg-stone-900 text-white font-medium text-[10px] px-2.5 py-1 rounded hover:bg-stone-800 disabled:opacity-50">保存</button>
                          <button onClick={() => setEditId(null)} className="bg-white text-stone-500 border border-stone-200 font-medium text-[10px] px-2.5 py-1 rounded hover:bg-stone-50">取消</button>
                        </>
                      ) : confirmDeleteId === item.id ? (
                        <>
                          <button onClick={() => { run(() => mutateMenu(menuKey, { type: "delete", id: item.id })); setConfirmDeleteId(null); }} disabled={isSaving} className="bg-red-600 text-white font-medium text-[10px] px-2 py-1 rounded hover:bg-red-700 disabled:opacity-50">削除</button>
                          <button onClick={() => setConfirmDeleteId(null)} className="bg-white text-stone-500 border border-stone-200 font-medium text-[10px] px-2 py-1 rounded hover:bg-stone-50">戻る</button>
                        </>
                      ) : (
                        <>
                          {!item.hideInRegister && (
                            <button onClick={() => run(() => mutateMenu(menuKey, { type: "toggleSoldOut", id: item.id, value: !item.soldOut }))} disabled={isSaving} className={`text-[10px] uppercase tracking-wider font-bold px-2.5 py-1 rounded-full transition-colors disabled:opacity-50 ${item.soldOut ? "bg-red-500 text-white hover:bg-red-600" : "bg-emerald-50 text-emerald-600 hover:bg-emerald-100"}`}>
                              {item.soldOut ? "在庫なし" : "販売中"}
                            </button>
                          )}
                          <button onClick={() => startEdit(item)} className="text-stone-400 hover:text-stone-700 text-xs font-medium">編集</button>
                          <button onClick={() => setConfirmDeleteId(item.id)} className="text-stone-400 hover:text-red-600 text-xs font-medium">削除</button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}