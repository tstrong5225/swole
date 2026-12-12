import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const L = createRequire(import.meta.url)("../../public/sw-lib.js");
const O = "https://x.test";
const u = (p: string) => new URL(p, O);

describe("sw-lib", () => {
  it("pageKey ignores query/trailing slash", () => {
    expect(L.pageKey("/")).toBe("/");
    expect(L.pageKey("/exercise/")).toBe("/exercise");
    expect(L.pageKey(u("/history/view?id=3").pathname)).toBe("/history/view");
  });
  it("classifies requests", () => {
    const h = new Headers();
    expect(L.classify("POST", u("/"), O, "navigate", h)).toBe("skip");
    expect(L.classify("GET", new URL("https://other.test/a"), O, "cors", h)).toBe("skip");
    expect(L.classify("GET", u("/sw.js"), O, "same-origin", h)).toBe("skip");
    expect(L.classify("GET", u("/exercises?_rsc=abc"), O, "cors", h)).toBe("rsc");
    expect(L.classify("GET", u("/exercises"), O, "cors", new Headers({ RSC: "1" }))).toBe("rsc");
    expect(L.classify("GET", u("/exercise?id=1"), O, "navigate", h)).toBe("navigate");
    expect(L.classify("GET", u("/_next/static/chunks/a.js"), O, "no-cors", h)).toBe("immutable");
    expect(L.classify("GET", u("/seed/exercises.json"), O, "cors", h)).toBe("seed");
    expect(L.classify("GET", u("/seed/exercises.json?v=2"), O, "cors", h)).toBe("seed");
    expect(L.classify("GET", u("/_next/static/a.js"), O, "no-cors", new Headers({ Range: "bytes=0-9" }))).toBe("skip");
  });
  it("extracts hashed assets once", () => {
    const html = `<link href="/_next/static/css/a.css"/><script src="/_next/static/chunks/b-1.js"></script>"/_next/static/chunks/b-1.js"`;
    expect(L.extractAssets(html)).toEqual(["/_next/static/css/a.css", "/_next/static/chunks/b-1.js"]);
  });
  it("names caches by revision and lists versioned seed urls", () => {
    expect(L.cacheName("abc")).toBe("swole-abc");
    expect(L.seedUrls(3)).toContain("/seed/exercises.json?v=3");
  });
  it("only caches clean 200 responses", () => {
    const r = (o: object) => ({ status: 200, redirected: false, type: "basic", ...o });
    expect(L.isCacheable(r({}))).toBe(true);
    expect(L.isCacheable(r({ redirected: true }))).toBe(false);
    expect(L.isCacheable(r({ status: 206 }))).toBe(false);
    expect(L.isCacheable(r({ status: 404 }))).toBe(false);
    expect(L.isCacheable(r({ type: "opaque" }))).toBe(false);
  });
});
