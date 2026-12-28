import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_CONFIG } from "@/config";

const { opengraph, icons } = APP_CONFIG.metadata.images;
// An absolute URL is hosted elsewhere, so there is no file to check.
const localImages = Object.entries({ opengraph, ...icons }).filter(([, src]) => !/^https?:\/\//.test(src));

describe("configured app images", () => {
  it.each(localImages)("%s (%s) exists in public/", (_name, src) => {
    expect(existsSync(path.join(process.cwd(), "public", src))).toBe(true);
  });
});
