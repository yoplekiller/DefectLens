import { describe, expect, it } from "vitest";
import { MAX_IMAGE_BYTES, sniffImageKind, toHex, validateImageBytes } from "./validate";

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);

describe("sniffImageKind", () => {
  it("detects by magic bytes", () => {
    expect(sniffImageKind(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("png");
    expect(sniffImageKind(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("jpeg");
    expect(sniffImageKind(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50))).toBe("webp");
    expect(sniffImageKind(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe("gif");
  });
  it("rejects a renamed text / svg / pdf file", () => {
    const enc = new TextEncoder();
    expect(sniffImageKind(enc.encode("<svg xmlns=...>"))).toBeNull();
    expect(sniffImageKind(enc.encode("%PDF-1.7"))).toBeNull();
    expect(sniffImageKind(enc.encode("hello.png"))).toBeNull();
    expect(sniffImageKind(new Uint8Array())).toBeNull();
  });
});

describe("validateImageBytes", () => {
  const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  it("accepts a png up to the limit", () => {
    expect(validateImageBytes(png, MAX_IMAGE_BYTES)).toEqual({ ok: true, kind: "png" });
  });
  it("rejects empty and oversized files", () => {
    expect(validateImageBytes(png, 0).ok).toBe(false);
    expect(validateImageBytes(png, MAX_IMAGE_BYTES + 1).ok).toBe(false);
  });
  it("explains unsupported formats", () => {
    const r = validateImageBytes(new TextEncoder().encode("GIFX"), 10);
    expect(r).toMatchObject({ ok: false });
  });
});

it("toHex", () => {
  expect(toHex(new Uint8Array([0, 15, 255]).buffer)).toBe("000fff");
});
