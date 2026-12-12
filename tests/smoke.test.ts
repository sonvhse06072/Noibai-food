import { describe, expect, it } from "vitest";
import { APP_DESCRIPTION, APP_NAME, APP_TAGLINE } from "@/lib/app-info";

describe("app metadata smoke", () => {
  it("exports Vietnamese placeholder branding", () => {
    expect(APP_NAME).toBe("Nội Bài Food");
    expect(APP_TAGLINE.length).toBeGreaterThan(0);
    expect(APP_DESCRIPTION.length).toBeGreaterThan(0);
  });
});
