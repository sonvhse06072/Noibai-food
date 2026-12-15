"use client";

/** Nút −/+ chọn số lượng; mỗi nút tối thiểu 44×44 px. */
export function QuantityStepper({
  value,
  min,
  max,
  onChange,
  label,
  unit = "suất",
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Tên cho trình đọc màn hình, vd "Số suất Suất rang". */
  label: string;
  /** Đơn vị cho nhãn nút, vd "suất" hoặc "món". */
  unit?: string;
}) {
  const btn =
    "inline-flex h-11 min-h-[44px] w-11 min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-stone-300 bg-white text-xl font-bold text-stone-900 hover:bg-stone-100 disabled:opacity-40";
  return (
    <div role="group" aria-label={label} className="inline-flex shrink-0 items-center gap-1">
      <button
        type="button"
        className={btn}
        aria-label={`Bớt một ${unit}`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        −
      </button>
      <output
        aria-live="polite"
        data-testid="stepper-value"
        className="min-w-[2.5rem] text-center text-base font-semibold tabular-nums text-stone-900"
      >
        {value}
      </output>
      <button
        type="button"
        className={btn}
        aria-label={`Thêm một ${unit}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        +
      </button>
    </div>
  );
}
