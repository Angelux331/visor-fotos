import { describe, expect, it } from "vitest";
import { clampOffset, fitScale, neighbor, rotatedSize, stepZoom, zoomAround } from "./zoom";
import { parseSort, sortFiles } from "./sorting";
import { formatExifDate, formatSize, formatTenths } from "./format";
import { sanitize, DEFAULT_PREFS } from "./prefs";
import type { MediaFile } from "./types";

const file = (name: string, modified: number, size = 1): MediaFile => ({ path: `/f/${name}`, name, kind: "image", display: "direct", size, modified });

describe("zoom", () => {
  it("steps through levels", () => {
    expect(stepZoom(1, true)).toBe(1.25);
    expect(stepZoom(1, false)).toBe(0.75);
    expect(stepZoom(0.3, true)).toBe(0.333);
    expect(stepZoom(32, true)).toBe(32);
  });
  it("fits without enlarging small photos unless asked", () => {
    expect(fitScale({ w: 4000, h: 3000 }, { w: 800, h: 600 }, false)).toBe(0.2);
    expect(fitScale({ w: 400, h: 300 }, { w: 800, h: 600 }, false)).toBe(1);
    expect(fitScale({ w: 400, h: 300 }, { w: 800, h: 600 }, true)).toBe(2);
  });
  it("swaps sides when rotated a quarter turn", () => {
    expect(rotatedSize({ w: 4, h: 2 }, 1)).toEqual({ w: 2, h: 4 });
    expect(rotatedSize({ w: 4, h: 2 }, 2)).toEqual({ w: 4, h: 2 });
  });
  it("keeps the photo inside the box", () => {
    expect(clampOffset({ x: 500, y: -500 }, { w: 1000, h: 400 }, { w: 800, h: 600 })).toEqual({ x: 100, y: 0 });
  });
  it("zooms around the cursor", () => {
    expect(zoomAround({ x: 0, y: 0 }, 1, 2, { x: 100, y: 50 })).toEqual({ x: -100, y: -50 });
  });
  it("wraps or stops at the ends", () => {
    expect(neighbor(0, 5, -1, true)).toBe(4);
    expect(neighbor(0, 5, -1, false)).toBe(0);
    expect(neighbor(4, 5, 1, true)).toBe(0);
    expect(neighbor(0, 0, 1, true)).toBe(-1);
  });
});

describe("sorting", () => {
  it("sorts naturally and by date like the explorer", () => {
    const files = [file("foto10.jpg", 3), file("foto2.jpg", 1), file("Foto1.jpg", 2)];
    expect(sortFiles(files, { key: "name", direction: "asc" }).map((f) => f.name)).toEqual(["Foto1.jpg", "foto2.jpg", "foto10.jpg"]);
    expect(sortFiles(files, { key: "modified", direction: "desc" }).map((f) => f.name)).toEqual(["foto10.jpg", "Foto1.jpg", "foto2.jpg"]);
  });
  it("reads the explorer's --sort value", () => {
    expect(parseSort("modified:desc")).toEqual({ key: "modified", direction: "desc" });
    expect(parseSort("size")).toEqual({ key: "size", direction: "asc" });
    expect(parseSort("nada:asc")).toBeNull();
    expect(parseSort(null)).toBeNull();
  });
});

describe("format", () => {
  it("formats sizes and EXIF dates", () => {
    expect(formatSize(1536)).toBe("1,5 KB");
    expect(formatSize(1)).toBe("1 byte");
    expect(formatExifDate("2024:06:01 18:07:39")).toContain("2024");
    expect(formatExifDate("raro")).toBe("raro");
  });
  it("formats cut points with tenths", () => {
    expect(formatTenths(4.56)).toBe("0:04.5");
    expect(formatTenths(61.04)).toBe("1:01.0");
    expect(formatTenths(-1)).toBe("0:00.0");
  });
});

describe("prefs", () => {
  it("fits small photos by default", () => {
    expect(DEFAULT_PREFS.enlargeSmall).toBe(true);
    expect(sanitize({ ...DEFAULT_PREFS, enlargeSmall: undefined as never }).enlargeSmall).toBe(true);
  });
  it("repairs broken values", () => {
    const p = sanitize({ ...DEFAULT_PREFS, slideSeconds: 999, wheel: "x" as never, sort: { key: "bad" as never, direction: "desc" } });
    expect(p.slideSeconds).toBe(60);
    expect(p.wheel).toBe("zoom");
    expect(p.sort).toEqual({ key: "name", direction: "desc" });
  });
});

describe("ajustes de vídeo", () => {
  it("guarda los segundos de retroceder y avanzar dentro de sus límites", async () => {
    const { sanitize, DEFAULT_PREFS } = await import("./prefs");
    expect(DEFAULT_PREFS.skipBack).toBe(10);
    expect(DEFAULT_PREFS.skipForward).toBe(30);
    const p = sanitize({ ...DEFAULT_PREFS, skipBack: 0, skipForward: 999 });
    expect(p.skipBack).toBe(1);
    expect(p.skipForward).toBe(120);
    expect(sanitize({ ...DEFAULT_PREFS, videoLoop: true }).videoLoop).toBe(true);
  });
});
