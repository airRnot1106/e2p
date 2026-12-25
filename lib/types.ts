import { z } from "zod";

const tabIdSchema = z.number().int().nonnegative().brand("TabId");
const cssSelectorSchema = z.string().min(1).brand("CssSelector");

export type TabId = z.infer<typeof tabIdSchema>;

export type CssSelector = z.infer<typeof cssSelectorSchema>;

const cssRectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export type CssRect = Readonly<z.infer<typeof cssRectSchema>>;

const isolatedLayoutSchema = z.object({
  paperWidthPx: z.number().positive(),
  paperHeightPx: z.number().positive(),
  crop: cssRectSchema,
});

export type IsolatedLayout = Readonly<z.infer<typeof isolatedLayoutSchema>>;

export type CaptureError =
  | { readonly kind: "restricted-page"; readonly url: string }
  | { readonly kind: "target-gone"; readonly selector: CssSelector }
  | { readonly kind: "debugger-detached"; readonly reason: string }
  | { readonly kind: "page-count-mismatch"; readonly pages: number }
  | {
      readonly kind: "too-tall";
      readonly heightPx: number;
      readonly maxHeightPx: number;
    }
  | { readonly kind: "unexpected"; readonly message: string };

export const toContentScriptSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pick") }),
  z.object({ type: z.literal("cancel-pick") }),
  z.object({ type: z.literal("isolate"), selector: cssSelectorSchema }),
  z.object({ type: z.literal("restore") }),
]);

export type ToContentScript = z.infer<typeof toContentScriptSchema>;

export const toServiceWorkerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("picked"), selector: cssSelectorSchema }),
  z.object({ type: z.literal("pick-cancelled") }),
  z.object({ type: z.literal("cancel-received") }),
  z.object({ type: z.literal("isolated"), layout: isolatedLayoutSchema }),
  z.object({ type: z.literal("target-gone"), selector: cssSelectorSchema }),
  z.object({ type: z.literal("restored") }),
]);

export type ToServiceWorker = z.infer<typeof toServiceWorkerSchema>;

export const toTabId = (id: number) => tabIdSchema.parse(id);

export const toCssSelector = (selector: string) =>
  cssSelectorSchema.parse(selector);
