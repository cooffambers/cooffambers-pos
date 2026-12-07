"use client";

import { useState, useEffect, useMemo } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../lib/firebase";
import { EventDef, EventFolder } from "../lib/types";
import { createEventWithMenu } from "../lib/menu";
import { mutateEvents, mutateFolders } from "../lib/stores";
import { useToast } from "../lib/toast";

export default function EventHomeView({
  events = [],
  legacyEvents = [],
  isEventsLoading = false,
  onSelectEvent,
}: {
  events?: EventDef[];
  legacyEvents?: EventDef[];
  isEventsLoading?: boolean;
  onSelectEvent: (id: string) => void;
}) {
  const { showToast, showError } = useToast();

  // フォルダ一覧を Firestore (config/events) から購読
  const [folders, setFolders] = useState<EventFolder[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);

  // ヘッダー右上の「+ 新しい出店を作成」フォーム開閉
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [copyFromKey, setCopyFromKey] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  // フォルダ作成フォーム開閉
  const [isFolderCreateOpen, setIsFolderCreateOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");

  // フォルダ名編集
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState("");

  // 出店名編集
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editingEventTitle, setEditingEventTitle] = useState("");
  const [editingEventSubtitle, setEditingEventSubtitle] = useState("");

  useEffect(() => {
    const unsub = onSnapshot(doc(db, "config", "events"), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setFolders(Array.isArray(data.folders) ? (data.folders as EventFolder[]) : []);
      } else {
        setFolders([]);
      }
    });
    return () => unsub();
  }, []);

  // パンくずリストの階層パス構築
  const breadcrumbs = useMemo(() => {
    const chain: EventFolder[] = [];
    const visited = new Set<string>();
    let cursor = currentFolderId;
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const found = folders.find((f) => f.id === cursor);
      if (!found) break;
      chain.unshift(found);
      cursor = found.parentId ?? null;
    }
    return chain;
  }, [currentFolderId, folders]);

  // 階層パス付きのフォルダ選択肢（移動ドロップダウン用）
  const folderOptions = useMemo(() => {
    const buildPath = (f: EventFolder): string => {
      const names: string[] = [f.name];
      const visited = new Set<string>([f.id]);
      let pid = f.parentId ?? null;
      while (pid && !visited.has(pid)) {
        visited.add(pid);
        const parent = folders.find((x) => x.id === pid);
        if (!parent) break;
        names.unshift(parent.name);
        pid = parent.parentId ?? null;
      }
      return names.join(" / ");
    };
    return folders
      .map((f) => ({ id: f.id, label: buildPath(f) }))
      .sort((a, b) => a.label.localeCompare(b.label, "ja"));
  }, [folders]);

  // 現在のフォルダ直下にあるサブフォルダ
  const childFolders = useMemo(() => {
    return folders.filter((f) => (f.parentId ?? null) === currentFolderId);
  }, [folders, currentFolderId]);

  // 登録済みイベントと旧日付アーカイブを統合（旧日付データが events に登録されていればそちらの folderId / title を優先）
  const { visibleEvents, visibleLegacy } = useMemo(() => {
    const eventMap = new Map<string, EventDef>();
    for (const ev of events) eventMap.set(ev.id, ev);

    const activeEvents = events.filter(
      (ev) => !ev.isLegacy && (ev.folderId ?? null) === currentFolderId
    );

    const legacyList: { id: string; title: string; subtitle: string; folderId: string | null }[] = [];
    for (const leg of legacyEvents) {
      const registered = eventMap.get(leg.id);
      const fId = registered?.folderId ?? leg.folderId ?? null;
      if (fId === currentFolderId) {
        legacyList.push({
          id: leg.id,
          title: registered?.title || leg.title,
          subtitle: registered?.subtitle || leg.subtitle || "旧日付データ",
          folderId: fId,
        });
      }
    }

    return { visibleEvents: activeEvents, visibleLegacy: legacyList };
  }, [events, legacyEvents, currentFolderId]);

  // 各フォルダ内の直接アイテム件数カウント
  const countItemsInFolder = (folderId: string) => {
    const subCount = folders.filter((f) => f.parentId === folderId).length;
    const evCount = events.filter((e) => !e.isLegacy && e.folderId === folderId).length;
    const legCount = legacyEvents.filter((leg) => {
      const reg = events.find((e) => e.id === leg.id);
      return (reg?.folderId ?? leg.folderId ?? null) === folderId;
    }).length;
    return subCount + evCount + legCount;
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || isCreating) return;
    setIsCreating(true);
    try {
      const created = await createEventWithMenu({
        title: title.trim(),
        subtitle: subtitle.trim() || undefined,
        folderId: currentFolderId,
        copyFromMenuKey: copyFromKey || undefined,
      });
      setTitle("");
      setSubtitle("");
      setCopyFromKey("");
      setIsCreateOpen(false);
      showToast(`「${created.title}」を作成しました`);
      onSelectEvent(created.id);
    } catch (err) {
      console.error(err);
      showError("出店の作成に失敗しました");
    } finally {
      setIsCreating(false);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await mutateFolders({
        type: "add",
        name: newFolderName.trim(),
        parentId: currentFolderId,
      });
      setNewFolderName("");
      setIsFolderCreateOpen(false);
      showToast("フォルダを作成しました");
    } catch (err) {
      console.error(err);
      showError("フォルダの作成に失敗しました");
    }
  };

  const handleMoveEvent = async (eventId: string, targetFolderId: string, legacyTitle?: string) => {
    try {
      await mutateEvents({
        type: "moveToFolder",
        id: eventId,
        folderId: targetFolderId || null,
        legacyTitle,
      });
      showToast("移動しました");
    } catch (err) {
      console.error(err);
      showError("移動に失敗しました");
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f3ef] text-stone-900">
      {/* ヘッダー */}
      <header className="bg-white/90 backdrop-blur border-b border-stone-200 sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-stone-900 text-white flex items-center justify-center font-bold text-xs tracking-tighter">
              CF
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-stone-900">Cooffambers POS</div>
              <div className="text-[10px] font-medium tracking-widest text-stone-400 uppercase">
                EVENT &amp; STALL SELECTOR
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIsFolderCreateOpen((v) => !v);
                setIsCreateOpen(false);
              }}
              className="px-3.5 py-2 rounded-full text-xs font-semibold border border-stone-300 bg-white text-stone-700 hover:bg-stone-100 transition-colors"
            >
              {isFolderCreateOpen ? "閉じる" : "+ フォルダ作成"}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsCreateOpen((v) => !v);
                setIsFolderCreateOpen(false);
              }}
              className={`px-4 py-2 rounded-full text-xs font-semibold transition-colors ${
                isCreateOpen
                  ? "bg-stone-200 text-stone-800 hover:bg-stone-300"
                  : "bg-stone-900 text-white hover:bg-stone-800"
              }`}
            >
              {isCreateOpen ? "✕ 閉じる" : "+ 新しい出店を作成"}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-7 space-y-6">
        {/* タイトル・パンくずリスト */}
        <div className="space-y-2">
          <h1 className="text-2xl font-bold tracking-tight text-stone-900">出店を選択してください</h1>
          <p className="text-xs text-stone-500">
            選んだ出店の専用レジ・バリスタ・売上・期間集計へ移動します（フォルダ内にサブフォルダを作成して整理できます）。
          </p>

          {/* パンくずナビゲーション */}
          <nav className="flex items-center flex-wrap gap-1.5 pt-2 text-xs">
            <button
              type="button"
              onClick={() => setCurrentFolderId(null)}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                currentFolderId === null
                  ? "bg-stone-900 text-white"
                  : "bg-white border border-stone-200 text-stone-600 hover:bg-stone-100"
              }`}
            >
              ホーム
            </button>
            {breadcrumbs.map((crumb, index) => {
              const isLast = index === breadcrumbs.length - 1;
              return (
                <div key={crumb.id} className="flex items-center gap-1.5">
                  <span className="text-stone-400">/</span>
                  <button
                    type="button"
                    onClick={() => setCurrentFolderId(crumb.id)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      isLast
                        ? "bg-stone-900 text-white"
                        : "bg-white border border-stone-200 text-stone-600 hover:bg-stone-100"
                    }`}
                  >
                    {crumb.name}
                  </button>
                </div>
              );
            })}
          </nav>
        </div>

        {/* フォルダ（サブフォルダ）作成パネル */}
        {isFolderCreateOpen && (
          <form
            onSubmit={handleCreateFolder}
            className="bg-white rounded-2xl border-2 border-stone-900 p-5 shadow-sm space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-stone-900">
                {currentFolderId
                  ? `「${breadcrumbs[breadcrumbs.length - 1]?.name}」内にサブフォルダを作成`
                  : "新しいフォルダを作成"}
              </h2>
              <button
                type="button"
                onClick={() => setIsFolderCreateOpen(false)}
                className="text-xs text-stone-400 hover:text-stone-700"
              >
                キャンセル
              </button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                placeholder="例：2026年度 / 大学祭 / 定例出店"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                autoFocus
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm focus:outline-none focus:border-stone-900"
              />
              <button
                type="submit"
                disabled={!newFolderName.trim()}
                className="px-5 py-2.5 rounded-xl bg-stone-900 text-white text-xs font-semibold hover:bg-stone-800 disabled:bg-stone-200 disabled:text-stone-400"
              >
                フォルダを作成
              </button>
            </div>
          </form>
        )}

        {/* 新規出店プロジェクト作成パネル（ボタン押下時のみ表示） */}
        {isCreateOpen && (
          <form
            onSubmit={handleCreateEvent}
            className="bg-white rounded-2xl border-2 border-stone-900 p-5 sm:p-6 shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-stone-900">
                新しい出店プロジェクトを作成
                {currentFolderId && (
                  <span className="ml-2 text-xs font-normal text-stone-500">
                    （保存先: {breadcrumbs[breadcrumbs.length - 1]?.name}）
                  </span>
                )}
              </h2>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="text-xs text-stone-400 hover:text-stone-700"
              >
                キャンセル
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1.5">
                  出店タイトル <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="例：第78回東北大学祭（模擬店）"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  autoFocus
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm focus:outline-none focus:border-stone-900"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1.5">
                  日程・場所メモ（任意）
                </label>
                <input
                  type="text"
                  placeholder="例：11/1〜11/3 3日間 / 川内キャンパス"
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm focus:outline-none focus:border-stone-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1.5">
                メニュー・カテゴリ設定の引き継ぎ（任意）
              </label>
              <select
                value={copyFromKey}
                onChange={(e) => setCopyFromKey(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm bg-white focus:outline-none focus:border-stone-900"
              >
                <option value="">引き継がない（空の状態でスタート）</option>
                {events
                  .filter((e) => !e.isLegacy)
                  .map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.title}
                    </option>
                  ))}
                {legacyEvents.map((leg) => (
                  <option key={leg.id} value={leg.id}>
                    {leg.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="px-4 py-2.5 rounded-xl border border-stone-300 text-xs font-semibold text-stone-600 hover:bg-stone-100"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={!title.trim() || isCreating}
                className="px-6 py-2.5 rounded-xl bg-stone-900 text-white text-xs font-semibold hover:bg-stone-800 disabled:bg-stone-200 disabled:text-stone-400"
              >
                {isCreating ? "作成中..." : "この出店を作成してレジへ進む →"}
              </button>
            </div>
          </form>
        )}

        {/* 読み込み表示 */}
        {isEventsLoading && (
          <div className="py-12 text-center text-xs text-stone-400">出店データを読み込み中…</div>
        )}

        {/* フォルダ（サブフォルダ）一覧 */}
        {!isEventsLoading && childFolders.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="text-xs font-bold text-stone-500">
              フォルダ（{childFolders.length}件）
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {childFolders.map((folder) => {
                const count = countItemsInFolder(folder.id);
                const isEditing = editingFolderId === folder.id;

                if (isEditing) {
                  return (
                    <div
                      key={folder.id}
                      className="bg-white rounded-xl border border-stone-400 p-3.5 space-y-2"
                    >
                      <input
                        type="text"
                        value={editingFolderName}
                        onChange={(e) => setEditingFolderName(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-sm border border-stone-300 rounded-lg"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingFolderId(null)}
                          className="px-2.5 py-1 text-xs text-stone-500 hover:bg-stone-100 rounded"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!editingFolderName.trim()) return;
                            await mutateFolders({
                              type: "rename",
                              id: folder.id,
                              name: editingFolderName.trim(),
                            });
                            setEditingFolderId(null);
                            showToast("フォルダ名を変更しました");
                          }}
                          className="px-3 py-1 text-xs font-semibold bg-stone-900 text-white rounded"
                        >
                          保存
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={folder.id}
                    className="bg-amber-50/70 hover:bg-amber-50 border border-amber-200/80 rounded-xl p-4 flex items-center justify-between gap-2 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => setCurrentFolderId(folder.id)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <span className="text-lg shrink-0">📁</span>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-stone-900 truncate">
                          {folder.name}
                        </div>
                        <div className="text-[11px] text-stone-500">{count}項目</div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFolderId(folder.id);
                          setEditingFolderName(folder.name);
                        }}
                        className="px-2 py-1 text-[11px] text-stone-500 hover:text-stone-900 rounded hover:bg-amber-100/70"
                      >
                        名前変更
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (
                            !confirm(
                              `フォルダ「${folder.name}」を削除しますか？（中のサブフォルダや出店は上の階層へ移動します）`
                            )
                          )
                            return;
                          await mutateFolders({ type: "delete", id: folder.id });
                          showToast("フォルダを削除しました");
                        }}
                        className="px-2 py-1 text-[11px] text-stone-400 hover:text-red-600 rounded hover:bg-red-50"
                      >
                        削除
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 出店プロジェクト一覧 */}
        {!isEventsLoading && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold text-stone-500">
                出店プロジェクト（{visibleEvents.length}件）
              </h2>
            </div>

            {visibleEvents.length === 0 ? (
              <div className="bg-white/60 border border-dashed border-stone-300 rounded-xl py-8 text-center text-xs text-stone-400">
                この階層に出店プロジェクトはありません。右上の「+ 新しい出店を作成」から追加できます。
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {visibleEvents.map((ev) => {
                  const isEditing = editingEventId === ev.id;
                  if (isEditing) {
                    return (
                      <div
                        key={ev.id}
                        className="bg-white rounded-xl border border-stone-400 p-4 space-y-2.5"
                      >
                        <input
                          type="text"
                          value={editingEventTitle}
                          onChange={(e) => setEditingEventTitle(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-sm font-bold border border-stone-300 rounded-lg"
                        />
                        <input
                          type="text"
                          placeholder="日程・メモ"
                          value={editingEventSubtitle}
                          onChange={(e) => setEditingEventSubtitle(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs border border-stone-300 rounded-lg"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingEventId(null)}
                            className="px-2.5 py-1 text-xs text-stone-500 hover:bg-stone-100 rounded"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!editingEventTitle.trim()) return;
                              await mutateEvents({
                                type: "rename",
                                id: ev.id,
                                title: editingEventTitle.trim(),
                                subtitle: editingEventSubtitle.trim() || undefined,
                              });
                              setEditingEventId(null);
                              showToast("出店情報を更新しました");
                            }}
                            className="px-3 py-1 text-xs font-semibold bg-stone-900 text-white rounded"
                          >
                            保存
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={ev.id}
                      className="bg-white rounded-xl border border-stone-200 hover:border-stone-400 p-4 flex flex-col justify-between gap-3 transition-all shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectEvent(ev.id)}
                        className="text-left flex items-start justify-between gap-2 group"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-stone-900 group-hover:text-[#8c682a] truncate">
                            {ev.title}
                          </div>
                          <div className="text-xs text-stone-400 mt-0.5 truncate">
                            {ev.subtitle || "日程メモなし"}
                          </div>
                        </div>
                        <span className="text-xs font-semibold text-stone-500 group-hover:text-stone-900 shrink-0">
                          開く →
                        </span>
                      </button>

                      <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-2">
                        <select
                          aria-label="フォルダ移動"
                          value={ev.folderId ?? ""}
                          onChange={(e) => handleMoveEvent(ev.id, e.target.value)}
                          className="text-[11px] text-stone-500 bg-stone-50 border border-stone-200 rounded px-2 py-1 max-w-[140px] truncate"
                        >
                          <option value="">📁 ホーム直下</option>
                          {folderOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              📁 {opt.label}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEventId(ev.id);
                              setEditingEventTitle(ev.title);
                              setEditingEventSubtitle(ev.subtitle || "");
                            }}
                            className="px-2 py-1 text-[11px] text-stone-500 hover:text-stone-900 rounded hover:bg-stone-100"
                          >
                            編集
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!confirm(`「${ev.title}」を一覧から削除しますか？`)) return;
                              await mutateEvents({ type: "delete", id: ev.id });
                              showToast("削除しました");
                            }}
                            className="px-2 py-1 text-[11px] text-stone-400 hover:text-red-600 rounded hover:bg-red-50"
                          >
                            削除
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* 旧形式の出店アーカイブ（日付別データ） */}
        {!isEventsLoading && visibleLegacy.length > 0 && (
          <section className="space-y-2.5 pt-2">
            <h2 className="text-xs font-bold text-stone-500">
              旧形式の出店アーカイブ（日付別データ・{visibleLegacy.length}件）
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {visibleLegacy.map((leg) => (
                <div
                  key={leg.id}
                  className="bg-white/90 rounded-xl border border-stone-200 hover:border-stone-400 p-4 flex flex-col justify-between gap-2.5 transition-all"
                >
                  <button
                    type="button"
                    onClick={() => onSelectEvent(leg.id)}
                    className="text-left flex items-center justify-between gap-2 group"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-stone-900 truncate">
                        {leg.title}
                      </div>
                      <div className="text-[11px] text-stone-400 mt-0.5">{leg.subtitle}</div>
                    </div>
                    <span className="text-xs font-semibold text-stone-500 group-hover:text-stone-900 shrink-0">
                      開く →
                    </span>
                  </button>

                  <div className="pt-2 border-t border-stone-100 flex items-center justify-between">
                    <span className="text-[10px] text-stone-400">格納先</span>
                    <select
                      aria-label="フォルダ移動"
                      value={leg.folderId ?? ""}
                      onChange={(e) => handleMoveEvent(leg.id, e.target.value, leg.title)}
                      className="text-[11px] text-stone-500 bg-stone-50 border border-stone-200 rounded px-2 py-1 max-w-[170px] truncate"
                    >
                      <option value="">📁 ホーム直下</option>
                      {folderOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          📁 {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}