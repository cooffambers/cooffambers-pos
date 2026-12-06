"use client";

import { useState, useRef } from "react";
import { EventDef } from "../lib/types";
import { createEventWithMenu } from "../lib/menu";
import { useToast } from "../lib/toast";

function useJapaneseInput(setValue: (v: string) => void) {
  const composing = useRef(false);
  return {
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValue(e.target.value),
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: (e: React.CompositionEvent<HTMLInputElement>) => {
      composing.current = false;
      setValue(e.currentTarget.value);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter" && composing.current) e.preventDefault();
    },
  };
}

export default function EventHomeView({
  events,
  legacyEvents,
  isEventsLoading,
  onSelectEvent,
}: {
  events: EventDef[];
  legacyEvents: EventDef[];
  isEventsLoading: boolean;
  onSelectEvent: (eventId: string) => void;
}) {
  const { showToast, showError } = useToast();
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [copyFromId, setCopyFromId] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const titleInput = useJapaneseInput(setTitle);
  const subtitleInput = useJapaneseInput(setSubtitle);

  const allCopySources = [...events, ...legacyEvents];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || isCreating) return;
    setIsCreating(true);
    try {
      const created = await createEventWithMenu({
        title: title.trim(),
        subtitle: subtitle.trim() || undefined,
        copyFromMenuKey: copyFromId || undefined,
      });
      showToast(`出店「${created.title}」を作成しました`);
      setTitle("");
      setSubtitle("");
      setCopyFromId("");
      setShowCreate(false);
      onSelectEvent(created.id);
    } catch (err) {
      console.error("出店作成エラー:", err);
      showError("出店の作成に失敗しました。");
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-100 text-zinc-900 flex flex-col">
      <header className="bg-white border-b border-zinc-200 h-14 flex items-center">
        <div className="w-full max-w-4xl mx-auto px-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Cooffambers"
              className="w-8 h-8 rounded-full object-cover ring-1 ring-zinc-200 bg-white shrink-0"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
            <div className="leading-none">
              <div className="text-sm font-extrabold tracking-tight text-zinc-900">Cooffambers POS</div>
              <div className="text-[9px] font-bold uppercase tracking-[0.24em] text-zinc-400 mt-0.5">
                EVENT &amp; STALL SELECTOR
              </div>
            </div>
          </div>

          <button
            onClick={() => setShowCreate((v) => !v)}
            className="bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold px-3.5 py-2 rounded-lg transition-colors active:scale-95"
          >
            {showCreate ? "閉じる" : "＋ 新しい出店を作成"}
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-6 sm:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-zinc-900">
              出店を選択してください
            </h1>
            <p className="text-xs text-zinc-500 mt-1">
              選んだ出店の専用レジ・バリスタ・売上・期間集計へ移動します（複数日のイベントも1つの出店にまとめて管理できます）。
            </p>
          </div>
        </div>

        {/* 新規出店作成パネル */}
        {(showCreate || (!isEventsLoading && events.length === 0)) && (
          <form
            onSubmit={handleCreate}
            className="bg-white rounded-2xl border-2 border-zinc-900 shadow-sm p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-zinc-900">新しい出店プロジェクトを作成</h2>
              {events.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="text-xs text-zinc-400 hover:text-zinc-700"
                >
                  キャンセル
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-zinc-700 mb-1">
                  出店タイトル <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="例：第78回東北大学祭（模擬店）"
                  value={title}
                  {...titleInput}
                  required
                  className="w-full px-3 py-2.5 border border-zinc-300 rounded-lg text-sm focus:border-zinc-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 mb-1">
                  日程・場所メモ（任意）
                </label>
                <input
                  type="text"
                  placeholder="例：11/1〜11/3 3日間 / 川内キャンパス"
                  value={subtitle}
                  {...subtitleInput}
                  className="w-full px-3 py-2.5 border border-zinc-300 rounded-lg text-sm focus:border-zinc-900 focus:outline-none"
                />
              </div>
            </div>

            {allCopySources.length > 0 && (
              <div>
                <label className="block text-xs font-bold text-zinc-700 mb-1">
                  メニュー・カテゴリ設定の引き継ぎ（任意）
                </label>
                <select
                  value={copyFromId}
                  onChange={(e) => setCopyFromId(e.target.value)}
                  className="w-full px-3 py-2.5 border border-zinc-300 rounded-lg text-sm bg-zinc-50 focus:border-zinc-900 focus:outline-none"
                >
                  <option value="">引き継がない（空の状態でスタート）</option>
                  {allCopySources.map((src) => (
                    <option key={src.id} value={src.id}>
                      「{src.title}」のメニュー・セット・カテゴリをコピー
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={isCreating || !title.trim()}
                className="bg-zinc-900 hover:bg-zinc-800 text-white font-bold text-sm px-6 py-2.5 rounded-xl transition-colors disabled:bg-zinc-200 disabled:text-zinc-400"
              >
                {isCreating ? "作成中…" : "この出店を作成してレジへ進む →"}
              </button>
            </div>
          </form>
        )}

        {/* 出店プロジェクト一覧 */}
        {isEventsLoading ? (
          <div className="text-center py-20 text-zinc-400 text-sm">出店データを読み込み中…</div>
        ) : (
          <div className="space-y-6">
            {events.length > 0 && (
              <div className="space-y-2.5">
                <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-400">
                  出店一覧（{events.length}）
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {events.map((ev) => (
                    <button
                      key={ev.id}
                      onClick={() => onSelectEvent(ev.id)}
                      className="group text-left bg-white hover:bg-zinc-900 border border-zinc-200 hover:border-zinc-900 rounded-2xl p-5 shadow-sm transition-all active:scale-[0.99] flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-100 text-amber-800 group-hover:bg-amber-500 group-hover:text-zinc-950 transition-colors">
                            EVENT
                          </span>
                          {ev.createdAt && (
                            <span className="text-[11px] text-zinc-400 group-hover:text-zinc-400 tnum">
                              作成: {new Date(ev.createdAt).toLocaleDateString("ja-JP")}
                            </span>
                          )}
                        </div>
                        <div className="text-lg font-black text-zinc-900 group-hover:text-white transition-colors leading-snug">
                          {ev.title}
                        </div>
                        {ev.subtitle && (
                          <div className="text-xs text-zinc-500 group-hover:text-zinc-300 mt-1">
                            {ev.subtitle}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-3 border-t border-zinc-100 group-hover:border-zinc-800 text-xs font-bold text-zinc-700 group-hover:text-amber-400">
                        <span>この出店を開く（レジ・製造・集計）</span>
                        <span>→</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 旧日付ベースデータの互換アーカイブ */}
            {legacyEvents.length > 0 && (
              <div className="space-y-2.5 pt-2">
                <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-400">
                  旧形式の出店アーカイブ（日付別データ・{legacyEvents.length}件）
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {legacyEvents.map((ev) => (
                    <button
                      key={ev.id}
                      onClick={() => onSelectEvent(ev.id)}
                      className="text-left bg-white/80 hover:bg-white border border-zinc-200 hover:border-zinc-400 rounded-xl p-3.5 transition-all flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-zinc-800 truncate">{ev.title}</div>
                        <div className="text-[10px] text-zinc-400 mt-0.5">旧日付データ</div>
                      </div>
                      <span className="text-xs font-bold text-zinc-400 shrink-0">開く →</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}