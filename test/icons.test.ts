import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { createManifest, ICON_SIZES } from "../manifest";

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const pngSize = (file: string) => {
  const bytes = readFileSync(file);

  return {
    isPng: bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
};

describe("extension icons", () => {
  it.for(ICON_SIZES)(
    "ships a %i px square PNG for the manifest and the toolbar button",
    (size) => {
      const manifest = createManifest("production");
      const iconPath = manifest.icons?.[size];

      expect(iconPath).toBe(`icon/${size}.png`);
      expect(manifest.action?.default_icon).toStrictEqual(manifest.icons);

      const file = path.join("public", iconPath ?? "");

      expect(existsSync(file)).toBeTruthy();
      expect(pngSize(file)).toStrictEqual({
        isPng: true,
        width: size,
        height: size,
      });
    }
  );
});
