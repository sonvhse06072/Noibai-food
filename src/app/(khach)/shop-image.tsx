/**
 * Ảnh quán/món, có chữ cái đầu thay thế khi chưa có ảnh.
 * Luôn có width/height (giữ chỗ, tránh trang nhảy khi ảnh tải xong) và mặc định
 * `loading="lazy"`; chỉ ảnh đầu trang (thấy ngay khi mở) mới đặt `eager`.
 * `size` là kích thước hiển thị (px): một số cho ảnh vuông, hoặc [rộng, cao].
 * Ảnh co theo khung (vd. `w-full aspect-[4/3]`) cần thêm `h-auto` để chiều cao theo tỉ lệ.
 */
export function ShopImage({
  src,
  name,
  size,
  eager = false,
  className = "",
}: {
  src: string | null;
  name: string;
  size: number | readonly [number, number];
  eager?: boolean;
  className?: string;
}) {
  if (src) {
    const [width, height] = typeof size === "number" ? [size, size] : size;
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={name}
        width={width}
        height={height}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className={`object-cover ${className}`}
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      className={`flex items-center justify-center bg-stone-100 text-2xl font-bold text-stone-400 ${className}`}
    >
      {name.trim().charAt(0).toUpperCase() || "Q"}
    </div>
  );
}
