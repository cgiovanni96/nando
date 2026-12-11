import { describe, expect, it } from "vitest";

import { assertSameOrigin, proxyApiRequest } from "./proxy";

const url = new URL("https://nando.example/api/system/echo");

function request(method: string, headers: Record<string, string>): Request {
  return new Request(url, { method, headers });
}

describe("assertSameOrigin", () => {
  it("accepts a mutation with matching origin and sec-fetch-site", () => {
    expect(() =>
      assertSameOrigin(
        request("POST", { origin: url.origin, "sec-fetch-site": "same-origin" }),
        url,
      ),
    ).not.toThrow();
  });

  it("accepts a mutation with a matching origin only", () => {
    expect(() => assertSameOrigin(request("POST", { origin: url.origin }), url)).not.toThrow();
  });

  it("rejects a cross-origin mutation", () => {
    expect(() =>
      assertSameOrigin(
        request("POST", {
          origin: "https://evil.example",
          "sec-fetch-site": "same-origin",
        }),
        url,
      ),
    ).toThrow(/Origin non valido/);
  });

  it("accepts the https origin when a proxy terminates TLS", () => {
    const upstream = new URL("http://nando.example/api/system/echo");

    expect(() =>
      assertSameOrigin(
        request("POST", {
          origin: "https://nando.example",
          "sec-fetch-site": "same-origin",
          "x-forwarded-proto": "https",
        }),
        upstream,
      ),
    ).not.toThrow();
  });

  it("still rejects another host or an http origin behind the TLS proxy", () => {
    const upstream = new URL("http://nando.example/api/system/echo");

    for (const origin of ["https://evil.example", "http://nando.example"]) {
      expect(() =>
        assertSameOrigin(request("POST", { origin, "x-forwarded-proto": "https" }), upstream),
      ).toThrow(/Origin non valido/);
    }
  });

  it("ignores x-forwarded-host", () => {
    expect(() =>
      assertSameOrigin(
        request("POST", {
          origin: "https://evil.example",
          "x-forwarded-host": "evil.example",
          "x-forwarded-proto": "https",
        }),
        url,
      ),
    ).toThrow(/Origin non valido/);
  });

  it("rejects a mutation without an origin", () => {
    expect(() => assertSameOrigin(request("POST", {}), url)).toThrow(/Origin mancante/);
  });

  it("does not check GET requests", () => {
    expect(() => assertSameOrigin(request("GET", {}), url)).not.toThrow();
  });
});

describe("proxyApiRequest", () => {
  it("does not proxy the internal health route", async () => {
    const response = await proxyApiRequest(new Request("http://localhost:3001/api/health"));

    expect(response.status).toBe(404);
  });
});
