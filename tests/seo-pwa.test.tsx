import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShopImage } from "@/app/(khach)/shop-image";
import manifest from "@/app/manifest";
import robots from "@/app/robots";
import { metadata as rootMetadata } from "@/app/layout";
import { metadata as adminMetadata } from "@/app/admin/layout";
import { metadata as quanMetadata } from "@/app/quan/layout";
import { metadata as loginMetadata } from "@/app/dang-nhap/page";
import { openGraphFor } from "@/lib/open-graph";

describe("ShopImage", () => {
  it("mặc định lazy, có width/height", () => {
    const html = renderToStaticMarkup(<ShopImage src="/a.png" name="Quán" size={64} />);
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('width="64"');
    expect(html).toContain('height="64"');
  });

  it("ảnh đầu trang tải ngay; kích thước [rộng, cao]", () => {
    const html = renderToStaticMarkup(<ShopImage src="/a.png" name="Quán" size={[400, 300]} eager />);
    expect(html).toContain('loading="eager"');
    expect(html).toContain('width="400"');
    expect(html).toContain('height="300"');
  });

  it("không có ảnh thì hiện chữ cái đầu, không có <img>", () => {
    const html = renderToStaticMarkup(<ShopImage src={null} name="bún" size={64} />);
    expect(html).not.toContain("<img");
    expect(html).toContain("B");
  });
});

describe("manifest và robots", () => {
  it("manifest: start_url /, standalone, theme_color, icon 192/512", () => {
    const m = manifest();
    expect(m.start_url).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBe("#b45309");
    expect(m.icons?.map((i) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  });

  it("robots chặn khu quản trị, khu quán, đăng nhập nhưng không chặn trang khách /quan/<id>", () => {
    const rules = robots().rules;
    const rule = Array.isArray(rules) ? rules[0] : rules;
    expect(rule.disallow).toEqual(["/admin", "/quan/mon", "/quan/don", "/quan/qr", "/dang-nhap"]);
    expect(rule.allow).toBe("/");
  });

  it("các trang bị chặn có noindex", () => {
    for (const md of [adminMetadata, quanMetadata, loginMetadata]) {
      expect(md.robots).toEqual({ index: false, follow: false });
    }
  });
});

describe("metadata", () => {
  it("metadataBase là URL hợp lệ", () => {
    expect(rootMetadata.metadataBase).toBeInstanceOf(URL);
  });

  it("openGraphFor dùng ảnh quán nếu có, không thì icon app", () => {
    const withImage = openGraphFor({ title: "Quán A", description: "Mô tả", image: "/uploads/a.png" });
    expect(withImage.images).toEqual([{ url: "/uploads/a.png", alt: "Quán A" }]);
    const without = openGraphFor({ title: "Quán A", description: "Mô tả", image: null });
    expect(JSON.stringify(without.images)).toContain("/icons/icon-512.png");
    expect(without).toMatchObject({ siteName: "Nội Bài Food", locale: "vi_VN", title: "Quán A" });
  });
});
