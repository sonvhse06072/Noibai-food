"use client";

import { useEffect, useId, useRef, useState } from "react";
import { NOTE_MAX } from "@/lib/khach/cart";

/**
 * Ghi chú thu gọn: mặc định chỉ có nút "+ Ghi chú" (cao ≥ 44 px); bấm thì mở ô
 * ghi chú và đưa con trỏ vào. Đã có nội dung thì ô hiện sẵn.
 */
export function CollapsibleNote({
  value,
  onChange,
  placeholder = "Vd: ít cơm, không hành",
  maxLength = NOTE_MAX,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
}) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [opened, setOpened] = useState(false);
  // Chỉ đưa con trỏ vào ô khi khách vừa bấm "+ Ghi chú" (không khi tải trang).
  const focusOnOpen = useRef(false);
  const open = opened || value.length > 0;

  useEffect(() => {
    if (open && focusOnOpen.current) {
      focusOnOpen.current = false;
      ref.current?.focus();
    }
  }, [open]);

  if (!open) {
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={() => {
          focusOnOpen.current = true;
          setOpened(true);
        }}
        className="inline-flex min-h-[44px] items-center rounded-lg px-1 text-sm font-semibold text-amber-800 hover:bg-amber-50"
      >
        + Ghi chú
      </button>
    );
  }

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-sm font-semibold text-stone-700">
        Ghi chú
      </label>
      <textarea
        ref={ref}
        id={id}
        rows={2}
        maxLength={maxLength}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 block w-full min-w-0 resize-y rounded-lg border border-stone-300 px-3 py-2 text-base text-stone-900"
      />
      <p className="mt-0.5 text-right text-xs text-stone-500">
        {value.length}/{maxLength}
      </p>
    </div>
  );
}
