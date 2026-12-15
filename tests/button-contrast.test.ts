import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Chữ trắng trên amber-500/600 chỉ đạt ~2,2–3,2:1, dưới ngưỡng WCAG AA 4,5:1.
// Nút chính dùng bg-amber-700 (≈5:1) với chữ trắng.
const SRC_DIR = join(__dirname, "..", "src");
const LOW_CONTRAST_BG = /^(?:[\w-]+:)*bg-amber-(?:500|600)(?:\/\d+)?$/;
const WHITE_TEXT = /^(?:[\w-]+:)*text-white(?:\/\d+)?$/;
// Chuỗi trong "", '' hoặc `` (template có thể nhiều dòng).
const STRING_LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

function findLowContrastClassNames(source: string): string[] {
  const hits: string[] = [];
  for (const match of source.matchAll(STRING_LITERAL)) {
    const tokens = match[0].slice(1, -1).split(/[\s"'`{}$]+/);
    if (tokens.some((t) => LOW_CONTRAST_BG.test(t)) && tokens.some((t) => WHITE_TEXT.test(t))) {
      hits.push(match[0]);
    }
  }
  return hits;
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return listSourceFiles(full);
    return /\.(tsx?|jsx?)$/.test(entry.name) ? [full] : [];
  });
}

describe("tương phản nút (chữ trắng không đi với amber-500/600)", () => {
  it("phát hiện tổ hợp xấu, kể cả hover: và template", () => {
    expect(findLowContrastClassNames(`<b className="bg-amber-600 text-white" />`)).toHaveLength(1);
    expect(findLowContrastClassNames(`const c = 'px-2 text-white hover:bg-amber-500';`)).toHaveLength(1);
    expect(findLowContrastClassNames("const c = `p-2 ${x} bg-amber-600/90\n text-white`;")).toHaveLength(1);
    expect(findLowContrastClassNames(`"bg-amber-700 text-white hover:bg-amber-800"`)).toHaveLength(0);
    expect(findLowContrastClassNames(`"bg-amber-600 text-stone-900"`)).toHaveLength(0);
    expect(findLowContrastClassNames(`"bg-amber-50 text-white"`)).toHaveLength(0);
  });

  it("không file nào trong src/ dùng text-white cùng bg-amber-500/600", () => {
    const files = listSourceFiles(SRC_DIR);
    expect(files.length).toBeGreaterThan(0);
    const offenders = files.flatMap((file) =>
      findLowContrastClassNames(readFileSync(file, "utf8")).map(
        (hit) => `${relative(SRC_DIR, file)}: ${hit}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});
