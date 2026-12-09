"use client";

import { useState, useRef, useEffect } from "react";
import { doc, setDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import {
  MenuItem,
  CatDef,
  SetComponent,
  AlertSettings,
  DEFAULT_ALERT_SETTINGS,
} from "../lib/types";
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
  components,
  onChangeComponents,
  candidateItems,
  categories,
}: {
  isSet: boolean;
  onToggleSet: (v: boolean) => void;
  components: SetComponent[];
  onChangeComponents: (next: SetComponent[]) => void;
  candidateItems: MenuItem[];
  categories: CatDef[];
}) {
  const toggleItem = (itemId: string) => {
    const exists = components.some((c) => c.itemId === itemId);
    if (exists) {
      onChangeComponents(components.filter((c) => c.itemId !== itemId));
    } else {
      onChangeComponents([...components, { itemId, quantity: 1 }]);
    }
  };

  const updateItemQty = (itemId: string, rawVal: string) => {
    const num = Number(rawVal);
    onChangeComponents(
      components.map((c) =>
        c.itemId === itemId ? { ...c, quantity: Number.isFinite(num) && num >= 0 ? num : 0 } : c
      )
    );
  };

  const groupedCandidates = categories
    .map((cat) => ({
      categoryName: cat.name,
      items: candidateItems.filter((m) => m.category === cat.name),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="bg-white border border-stone-200 rounded-lg p-3 space-y-3">
      <label className="flex items-center justify-between cursor-pointer">
        <div>
          <span className="text-xs font-bold text-stone-800">セット商品として設定（飲み比べ・ドリンク＋フード等）</span>
          <p className="text-[11px] text-stone-400">
            オンにすると、選択した各アイテムの担当カテゴリタブ（バリスタ画面）へ設定した数量分だけ自動振り分けされます。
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
        <div className="pt-2.5 border-t border-stone-100 space-y-3">
          <div>
            <div className="text-xs font-semibold text-stone-700 mb-2">
              ① セットに含めるアイテムを選択（全カテゴリから複数選択可）:
            </div>
            {groupedCandidates.length === 0 ? (
              <p className="text-xs text-stone-400">選択できる単品・専用アイテムがまだありません。</p>
            ) : (
              <div className="space-y-2.5">
                {groupedCandidates.map((group) => (
                  <div key={group.categoryName} className="bg-stone-50/70 p-2 rounded-md border border-stone-100">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1.5">
                      {group.categoryName}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {group.items.map((cand) => {
                        const checked = components.some((c) => c.itemId === cand.id);
                        return (
                          <button
                            key={cand.id}
                            type="button"
                            onClick={() => toggleItem(cand.id)}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors flex items-center gap-1 ${
                              checked
                                ? "bg-[#a8823f]/15 border-[#a8823f] text-stone-900 font-semibold"
                                : "bg-white border-stone-200 text-stone-600 hover:bg-stone-100"
                            }`}
                          >
                            <span>{checked ? "✓ " : ""}{cand.name}</span>
                            {cand.hideInRegister && (
                              <span className="text-[9px] px-1 rounded bg-purple-100 text-purple-700 font-bold">
                                専用
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {components.length > 0 && (
            <div className="pt-2 border-t border-stone-100 space-y-1.5">
              <div className="text-xs font-semibold text-stone-700">
                ② 1セットあたりの消費数量（アイテムごとに個別指定）:
              </div>
              <div className="space-y-1.5">
                {components.map((comp) => {
                  const target = candidateItems.find((m) => m.id === comp.itemId);
                  return (
                    <div
                      key={comp.itemId}
                      className="flex flex-wrap items-center justify-between gap-2 bg-stone-50 px-2.5 py-1.5 rounded border border-stone-200"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {target && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-stone-200 text-stone-600 shrink-0">
                            {target.category}
                          </span>
                        )}
                        <span className="text-xs font-semibold text-stone-800 truncate">
                          {target?.name ?? comp.itemId}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="flex gap-1">
                          {[0.5, 1, 0].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => updateItemQty(comp.itemId, String(preset))}
                              className={`px-2 py-0.5 text-[11px] font-mono rounded border ${
                                comp.quantity === preset
                                  ? "bg-stone-800 text-white border-stone-800"
                                  : "bg-white text-stone-600 border-stone-200 hover:bg-stone-100"
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={comp.quantity}
                          onChange={(e) => updateItemQty(comp.itemId, e.target.value)}
                          className="w-16 px-2 py-0.5 border border-stone-300 rounded text-xs font-mono tnum bg-white text-right focus:border-[#a8823f] focus:outline-none"
                        />
                        <span className="text-[11px] text-stone-500">杯/個</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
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
  alertSettings = DEFAULT_ALERT_SETTINGS,
}: {
  menuKey: string;
  stores: StoreDef[];
  storeId: string;
  onChangeStore: (id: string) => void;
  menuItems: MenuItem[];
  categories: CatDef[];
  useTicket: boolean;
  showAvgTime: boolean;
  alertSettings?: AlertSettings;
}) {
  const { showError, showToast } = useToast();
  const [isSaving, setIsSaving] = useState(false);

  // 提供時間・アラート基準設定フォーム
  const [baristaPresetsText, setBaristaPresetsText] = useState(
    alertSettings.baristaPresets.join(", ")
  );
  const [baristaDefaultMin, setBaristaDefaultMin] = useState(
    String(alertSettings.baristaDefaultMin)
  );
  const [periodOverMin, setPeriodOverMin] = useState(
    String(alertSettings.periodOverMin)
  );

  useEffect(() => {
    setBaristaPresetsText(alertSettings.baristaPresets.join(", "));
    setBaristaDefaultMin(String(alertSettings.baristaDefaultMin));
    setPeriodOverMin(String(alertSettings.periodOverMin));
  }, [alertSettings]);

  const handleSaveAlertSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPresets = Array.from(
      new Set(
        baristaPresetsText
          .split(/[,、\s]+/)
          .map((s) => Math.floor(Number(s.trim())))
          .filter((n) => Number.isFinite(n) && n >= 1 && n <= 120)
      )
    ).sort((a, b) => a - b);

    const defMin = Math.floor(Number(baristaDefaultMin));
    const overMin = Math.floor(Number(periodOverMin));

    if (parsedPresets.length === 0) {
      showError("バリスタ画面の選択ボタン候補（1〜120分）を1つ以上入力してください。");
      return;
    }
    if (!Number.isFinite(defMin) || defMin < 1 || defMin > 120) {
      showError("バリスタ初期アラート時間は1〜120分の間で入力してください。");
      return;
    }
    if (!Number.isFinite(overMin) || overMin < 1 || overMin > 120) {
      showError("期間集計の超過判定ラインは1〜120分の間で入力してください。");
      return;
    }

    const nextPresets = Array.from(new Set([...parsedPresets, defMin])).sort((a, b) => a - b);

    run(async () => {
      await setDoc(
        doc(db, "config", "alertSettings"),
        {
          baristaPresets: nextPresets,
          baristaDefaultMin: defMin,
          periodOverMin: overMin,
        },
        { merge: true }
      );
      showToast("提供アラート・超過時間の基準を保存しました");
    });
  };

  // 通常メニュー追加フォーム
  const [newItemName, setNewItemName] = useState("");
  const [newItemPrice, setNewItemPrice] = useState("");
  const [newItemCategory, setNewItemCategory] = useState("");
  const [newItemHotPrice, setNewItemHotPrice] = useState("");
  const [newItemIcePrice, setNewItemIcePrice] = useState("");
  const [newItemStock, setNewItemStock] = useState("");
  const [newItemIsSet, setNewItemIsSet] = useState(false);
  const [newItemSetComponents, setNewItemSetComponents] = useState<SetComponent[]>([]);

  // セット専用アイテム（レジ非表示・全カテゴリ対応）追加フォーム
  const [newHiddenItemName, setNewHiddenItemName] = useState("");
  const [newHiddenItemCat, setNewHiddenItemCat] = useState("");

  // メニュー行のインライン編集
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editHotPrice, setEditHotPrice] = useState("");
  const [editIcePrice, setEditIcePrice] = useState("");
  const [editStock, setEditStock] = useState("");
  const [editIsSet, setEditIsSet] = useState(false);
  const [editSetComponents, setEditSetComponents] = useState<SetComponent[]>([]);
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
  const hiddenItemCat = categories.some((c) => c.name === newHiddenItemCat)
    ? newHiddenItemCat
    : categories[0]?.name ?? "";

  const newItemNameInput = useJapaneseInput(setNewItemName);
  const newHiddenItemNameInput = useJapaneseInput(setNewHiddenItemName);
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
    if (newItemIsSet && newItemSetComponents.length === 0) {
      showError("セット商品に含めるアイテムを1つ以上選択してください。");
      return;
    }
    const price = resolvePrice(rawPrice, hotPrice, icePrice);
    const stock = newItemStock.trim() ? parseToNumber(newItemStock) : undefined;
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
            setComponents: newItemSetComponents,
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
    setNewItemSetComponents([]);
  };

  // ---- セット専用アイテム追加 ----
  const handleAddHiddenItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHiddenItemName.trim() || !hiddenItemCat) return;
    run(async () => {
      await mutateMenu(menuKey, {
        type: "add",
        item: {
          id: `setonly_${Date.now()}`,
          name: newHiddenItemName.trim(),
          price: 0,
          category: hiddenItemCat,
          soldOut: false,
          hideInRegister: true,
        },
      });
      showToast(`セット専用アイテム「${newHiddenItemName.trim()}」（${hiddenItemCat}）を追加しました`);
    });
    setNewHiddenItemName("");
  };

  const startEdit = (item: MenuItem) => {
    setEditId(item.id);
    setEditName(item.name);
    setEditCategory(item.category);
    setEditPrice(item.hotPrice != null || item.icePrice != null ? "" : String(item.price));
    setEditHotPrice(item.hotPrice != null ? String(item.hotPrice) : "");
    setEditIcePrice(item.icePrice != null ? String(item.icePrice) : "");
    setEditStock(item.stock != null ? String(item.stock) : "");
    setEditIsSet(Boolean(item.isSet));
    setEditSetComponents(item.setComponents ? item.setComponents.map((c) => ({ ...c })) : []);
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
    if (editIsSet && editSetComponents.length === 0) {
      showError("セット商品に含めるアイテムを1つ以上選択してください。");
      return;
    }
    const price = item.hideInRegister ? 0 : resolvePrice(rawPrice, hotPrice, icePrice);
    const nextCategory = categories.some((c) => c.name === editCategory) ? editCategory : item.category;
    run(() =>
      mutateMenu(menuKey, {
        type: "editItem",
        id: item.id,
        name: editName.trim(),
        category: nextCategory,
        price,
        hotPrice,
        icePrice,
        stock,
        hideInRegister: item.hideInRegister,
        isSet: editIsSet,
        setComponents: editIsSet ? editSetComponents : undefined,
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
  const allNonSetCandidates = menuItems.filter((m) => !m.isSet);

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

      {/* 提供アラート・超過時間の基準設定 */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-[0_1px_3px_rgba(40,33,26,0.05)] p-6">
        <div className="flex items-center justify-between gap-2 mb-1">
          <h2 className="text-sm font-semibold text-stone-800 flex items-center gap-1.5">
            提供アラート・超過時間の基準設定
            <InfoTip
              text="バリスタ画面で「🚨 最優先」赤枠アラートを出す経過分数（選択肢ボタンと初期値）と、期間集計で「超過注文」としてカウントする経過分数を設定できます。全端末に即座に反映されます。"
              align="left"
            />
          </h2>
          <button
            type="button"
            onClick={() => {
              setBaristaPresetsText("10, 15, 20");
              setBaristaDefaultMin("10");
              setPeriodOverMin("10");
            }}
            className="text-[11px] font-semibold text-stone-500 hover:text-stone-800 underline"
          >
            標準値(10/15/20分)に戻す
          </button>
        </div>
        <p className="text-xs text-stone-500 mb-4">
          ハンドドリップや混雑状況に合わせて、アラート発動時間と集計上の超過ラインを調整できます。
        </p>

        <form onSubmit={handleSaveAlertSettings} className="bg-stone-50 p-4 rounded-lg border border-stone-200 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                バリスタ選択肢ボタン（カンマ区切り）
              </label>
              <input
                type="text"
                value={baristaPresetsText}
                onChange={(e) => setBaristaPresetsText(e.target.value)}
                placeholder="例: 10, 15, 20"
                className="w-full px-2.5 py-2 border border-stone-300 rounded-md text-sm font-mono bg-white focus:border-[#a8823f] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                バリスタ初期アラート基準（分）
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={baristaDefaultMin}
                  onChange={(e) => setBaristaDefaultMin(e.target.value)}
                  className="w-full px-2.5 py-2 border border-stone-300 rounded-md text-sm font-mono tnum bg-white focus:border-[#a8823f] focus:outline-none"
                />
                <span className="text-xs text-stone-500 shrink-0">分</span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                期間集計の超過注文ライン（分）
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={periodOverMin}
                  onChange={(e) => setPeriodOverMin(e.target.value)}
                  className="w-full px-2.5 py-2 border border-stone-300 rounded-md text-sm font-mono tnum bg-white focus:border-[#a8823f] focus:outline-none"
                />
                <span className="text-xs text-stone-500 shrink-0">分</span>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSaving}
              className="bg-stone-900 hover:bg-stone-800 text-white font-medium px-5 py-2 rounded-lg text-xs transition-colors disabled:opacity-50"
            >
              アラート基準を保存
            </button>
          </div>
        </form>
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
            <InfoTip text="レジに表示される商品を追加・編集します。セット商品はカテゴリをまたいで構成アイテムと個別数量を設定できます。" align="left" />
          </h2>
          <form onSubmit={handleAddItem} className="flex flex-col gap-3 bg-stone-50 p-3.5 rounded-lg border border-stone-200">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <select
                value={itemCat}
                onChange={(e) => setNewItemCategory(e.target.value)}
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
              components={newItemSetComponents}
              onChangeComponents={setNewItemSetComponents}
              candidateItems={allNonSetCandidates}
              categories={categories}
            />
          </form>
        </div>

        {/* セット専用アイテム追加フォーム */}
        <div className="bg-purple-50/60 border border-purple-200/80 rounded-lg p-3.5">
          <div className="flex items-center gap-1.5 mb-1">
            <span className="text-xs font-bold text-purple-900">セット専用アイテムを追加（レジには表示されません）</span>
          </div>
          <p className="text-[11px] text-purple-700/80 mb-2.5">
            単品販売しない飲み比べ専用のコーヒー豆や、セット専用のミニお菓子・アレンジ等を登録できます。選んだカテゴリのバリスタ画面へ指示が飛びます。
          </p>
          <form onSubmit={handleAddHiddenItem} className="flex flex-col sm:flex-row gap-2">
            <select
              value={hiddenItemCat}
              onChange={(e) => setNewHiddenItemCat(e.target.value)}
              className="w-full sm:w-1/3 px-2.5 py-2 border border-purple-200 rounded-md focus:border-purple-500 focus:outline-none text-sm bg-white font-medium"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="名前（例：飲み比べ用 Kenya / ミニフィナンシェ）"
              value={newHiddenItemName}
              {...newHiddenItemNameInput}
              className="flex-1 px-2.5 py-2 border border-purple-200 rounded-md focus:border-purple-500 focus:outline-none text-sm bg-white"
            />
            <button
              type="submit"
              disabled={isSaving || !newHiddenItemName.trim()}
              className="bg-purple-800 hover:bg-purple-900 text-white font-medium px-4 py-2 rounded-lg text-sm whitespace-nowrap shrink-0 transition-colors disabled:bg-stone-200 disabled:text-stone-400"
            >
              専用アイテム追加
            </button>
          </form>
        </div>

        {/* 登録済み一覧 */}
        <div className="space-y-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-stone-400">登録メニュー・専用アイテム（{menuItems.length}）</h3>
          {menuItems.length === 0 ? (
            <p className="text-sm text-stone-400 py-6 text-center border border-dashed border-stone-200 rounded-lg">メニューが登録されていません。</p>
          ) : (
            <div className="grid grid-cols-1 gap-1.5">
              {menuItems.map((item, idx) => {
                const editCandidates = menuItems.filter((m) => !m.isSet && m.id !== item.id);
                const resolvedComponents = (item.setComponents ?? []).map((comp) => {
                  const target = menuItems.find((m) => m.id === comp.itemId);
                  return `${target?.name ?? comp.itemId}×${comp.quantity}`;
                });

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

                      {editId !== item.id && (
                        <span className="text-[10px] uppercase tracking-wider bg-stone-100 px-2 py-0.5 rounded text-stone-500 font-semibold shrink-0 mt-0.5">{item.category}</span>
                      )}

                      {editId === item.id ? (
                        <div className="flex flex-col gap-2 min-w-0 flex-1">
                          <div className="flex flex-col sm:flex-row gap-2">
                            <select
                              value={editCategory}
                              onChange={(e) => setEditCategory(e.target.value)}
                              className="w-full sm:w-1/3 px-2 py-1 border border-stone-300 rounded text-sm bg-white font-medium focus:border-[#a8823f] focus:outline-none"
                            >
                              {categories.map((c) => (
                                <option key={c.id} value={c.name}>{c.name}</option>
                              ))}
                            </select>
                            <input value={editName} {...editNameInput} className="flex-1 min-w-0 px-2 py-1 border border-stone-300 rounded text-sm focus:border-[#a8823f] focus:outline-none" />
                          </div>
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
                                components={editSetComponents}
                                onChangeComponents={setEditSetComponents}
                                candidateItems={editCandidates}
                                categories={categories}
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
                                セット商品
                              </span>
                            )}
                          </div>
                          {item.isSet && resolvedComponents.length > 0 && (
                            <div className="text-[11px] text-stone-400 mt-0.5 truncate">
                              構成: {resolvedComponents.join(" / ")}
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