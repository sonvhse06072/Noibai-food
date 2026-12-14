/** Ảnh quán/món, có chữ cái đầu thay thế khi chưa có ảnh. */
export function ShopImage({
  src,
  name,
  className = "",
}: {
  src: string | null;
  name: string;
  className?: string;
}) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={name} className={`object-cover ${className}`} />;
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
