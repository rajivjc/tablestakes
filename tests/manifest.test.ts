import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";

const ROOT = join(__dirname, "..");

describe("web app manifest", () => {
  const m = manifest();

  it("has the install fields", () => {
    expect(m).toMatchObject({
      name: "TableStakes",
      short_name: "TableStakes",
      start_url: "/",
      display: "standalone",
      background_color: "#0a0a0c",
      theme_color: "#0a0a0c",
    });
  });

  it("lists 192 and 512 icons plus a maskable 512, each backed by a route", () => {
    const icons = m.icons ?? [];
    expect(icons.map((i) => [i.sizes, i.purpose])).toEqual([
      ["192x192", "any"],
      ["512x512", "any"],
      ["512x512", "maskable"],
    ]);
    for (const icon of icons) {
      expect(icon.type).toBe("image/png");
      expect(existsSync(join(ROOT, "app", ...icon.src.split("/").filter(Boolean), "route.tsx"))).toBe(true);
    }
  });
});
