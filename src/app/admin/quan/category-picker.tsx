"use client";

import { useId, useMemo, useState, type KeyboardEvent } from "react";
import {
  CATEGORY_MAX_PER_SHOP,
  CATEGORY_NAME_MAX,
  categoryKey,
  cleanCategoryName,
  suggestCategories,
} from "@/lib/admin/category-match";

export interface CategoryPickerProps {
  /** Every saved category name (suggestion source). */
  options: readonly string[];
  /** Categories already chosen for this shop. */
  initial: readonly string[];
  error?: string;
}

type Choice = { kind: "existing"; name: string } | { kind: "new"; name: string };

function dedupe(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = cleanCategoryName(raw);
    const key = categoryKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/**
 * Multi-select for dish categories: pick from the saved list or type a new one.
 * Suggestions match without accents and case ("bun" finds "Bún bò"). A typed
 * name equal to a saved one (ignoring accents/case) reuses the saved spelling,
 * so the server never stores a duplicate.
 */
export function CategoryPicker({ options, initial, error }: CategoryPickerProps) {
  const baseId = useId();
  const inputId = `${baseId}-input`;
  const listId = `${baseId}-list`;
  const hintId = `${baseId}-hint`;
  const [selected, setSelected] = useState<string[]>(() => dedupe(initial));
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const optionByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const name of options) map.set(categoryKey(name), name);
    return map;
  }, [options]);

  const selectedKeys = useMemo(
    () => new Set(selected.map((name) => categoryKey(name))),
    [selected],
  );

  const choices: Choice[] = useMemo(() => {
    const draftKey = categoryKey(draft);
    if (!draftKey) return [];
    const list: Choice[] = suggestCategories(draft, options, selectedKeys).map((name) => ({
      kind: "existing" as const,
      name,
    }));
    if (!optionByKey.has(draftKey) && !selectedKeys.has(draftKey)) {
      list.push({ kind: "new", name: cleanCategoryName(draft) });
    }
    return list;
  }, [draft, options, optionByKey, selectedKeys]);

  const full = selected.length >= CATEGORY_MAX_PER_SHOP;
  const showList = open && choices.length > 0 && !full;

  function add(raw: string) {
    const name = cleanCategoryName(raw).slice(0, CATEGORY_NAME_MAX).trim();
    const key = categoryKey(name);
    setDraft("");
    setActive(0);
    if (!key || selectedKeys.has(key) || full) return;
    setSelected((prev) => [...prev, optionByKey.get(key) ?? name]);
  }

  function remove(name: string) {
    setSelected((prev) => prev.filter((item) => item !== name));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      if (event.key === "Enter" && !draft.trim()) return; // let Enter submit the form
      event.preventDefault();
      const choice = showList ? choices[Math.min(active, choices.length - 1)] : undefined;
      add(choice ? choice.name : draft);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((i) => (choices.length ? (i + 1) % choices.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => (choices.length ? (i - 1 + choices.length) % choices.length : 0));
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "Backspace" && draft === "" && selected.length > 0) {
      setSelected((prev) => prev.slice(0, -1));
    }
  }

  return (
    <div>
      <label htmlFor={inputId} className="text-sm font-medium text-stone-700">
        Loại món
      </label>

      {selected.length > 0 ? (
        <ul aria-label="Loại món đã chọn" className="mt-2 flex flex-wrap gap-2">
          {selected.map((name) => (
            <li
              key={name}
              data-category-chip={name}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-amber-200 bg-amber-50 pl-3 text-sm font-medium text-amber-900"
            >
              <span className="break-all">{name}</span>
              <input type="hidden" name="categories" value={name} />
              <button
                type="button"
                onClick={() => remove(name)}
                aria-label={`Bỏ loại ${name}`}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-amber-800 hover:bg-amber-100"
              >
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="relative">
        <input
          id={inputId}
          name="categoryDraft"
          type="text"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-describedby={hintId}
          aria-activedescendant={showList ? `${listId}-${Math.min(active, choices.length - 1)}` : undefined}
          autoComplete="off"
          maxLength={CATEGORY_NAME_MAX}
          disabled={full}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          placeholder={full ? "Đã đủ số loại món" : "Ví dụ: Cơm, Bún, Phở"}
          className="mt-1 block min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200 disabled:bg-stone-100"
        />
        {showList ? (
          <ul
            id={listId}
            role="listbox"
            aria-label="Gợi ý loại món"
            className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-stone-200 bg-white py-1 shadow-lg"
          >
            {choices.map((choice, index) => (
              <li
                key={`${choice.kind}:${choice.name}`}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => {
                  event.preventDefault(); // keep focus in the input
                  add(choice.name);
                }}
                onMouseEnter={() => setActive(index)}
                className={`flex min-h-[44px] cursor-pointer items-center break-all px-3 text-base ${
                  index === active ? "bg-amber-50 text-amber-900" : "text-stone-800"
                }`}
              >
                {choice.kind === "new" ? `Thêm loại mới “${choice.name}”` : choice.name}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <p id={hintId} className="mt-1 text-xs text-stone-500">
        Chọn từ gợi ý hoặc gõ loại mới rồi nhấn Enter. Loại mới được lưu lại để dùng cho quán khác.
      </p>
      {error ? <p className="mt-1 text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
