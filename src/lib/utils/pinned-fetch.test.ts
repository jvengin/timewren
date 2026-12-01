import type dns from "node:dns";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPinnedFetch, createSafeLookup } from "./pinned-fetch";

let server: http.Server;
let port: number;
let hits = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    hits++;
    if (req.url === "/big-chunked") {
      // Uden content-length: to bidder à 1 KB
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("a".repeat(1024));
      res.end("b".repeat(1024));
      return;
    }
    if (req.url === "/big-declared") {
      res.writeHead(200, {
        "content-type": "text/plain",
        "content-length": "2048",
      });
      res.end("c".repeat(2048));
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "http://169.254.169.254/" });
      res.end();
      return;
    }
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ method: req.method, body }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Et "offentligt" navn, hvis DNS-svar peger på loopback (rebinding) */
const rebindingLookup = ((
  _hostname: string,
  _options: dns.LookupOptions,
  callback: (err: null, addresses: dns.LookupAddress[]) => void,
) => {
  callback(null, [{ address: "127.0.0.1", family: 4 }]);
}) as unknown as typeof dns.lookup;

describe("pinnedFetch", () => {
  it("afviser forbindelsen, når navnet resolver til en intern adresse", async () => {
    hits = 0;
    const pinned = createPinnedFetch(
      createSafeLookup(undefined, rebindingLookup),
    );
    await expect(
      pinned(`http://models.example:${port}/v1/chat/completions`, {
        method: "POST",
        body: "{}",
      }),
    ).rejects.toThrow(/intern adresse/);
    expect(hits).toBe(0);
  });

  it("afviser interne IP-literaler uden opslag", async () => {
    hits = 0;
    const pinned = createPinnedFetch();
    await expect(pinned(`http://127.0.0.1:${port}/`)).rejects.toThrow(
      /blocked/,
    );
    expect(hits).toBe(0);
  });

  it("sender request og læser svar, når adressen er tilladt", async () => {
    const pinned = createPinnedFetch(
      createSafeLookup(() => false, rebindingLookup),
    );
    const res = await pinned(`http://models.example:${port}/v1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hej: 1 }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      method: "POST",
      body: JSON.stringify({ hej: 1 }),
    });
  });

  it("læser aldrig mere end loftet, heller ikke uden content-length", async () => {
    const pinned = createPinnedFetch(
      createSafeLookup(() => false, rebindingLookup),
      1500,
    );
    const res = await pinned(`http://models.example:${port}/big-chunked`);
    await expect(res.text()).rejects.toThrow(/for stort/);
    // Et for stort content-length afvises, før kroppen læses
    await expect(
      pinned(`http://models.example:${port}/big-declared`),
    ).rejects.toThrow(/ugyldigt HTTP-svar/);
    // Under loftet læses svaret som før
    const ok = createPinnedFetch(
      createSafeLookup(() => false, rebindingLookup),
      4096,
    );
    expect(
      await (await ok(`http://models.example:${port}/big-declared`)).text(),
    ).toHaveLength(2048);
  });

  it("følger aldrig omdirigeringer", async () => {
    const pinned = createPinnedFetch(
      createSafeLookup(() => false, rebindingLookup),
    );
    await expect(
      pinned(`http://models.example:${port}/redirect`),
    ).rejects.toThrow(/omdirigering/);
  });

  it("afviser kaldet ved en HTTP-status, som Response ikke tillader", async () => {
    // Rå TCP-server: node:http lader os ikke skrive status 999
    const raw = net.createServer((socket) => {
      socket.once("data", () => {
        socket.end(
          "HTTP/1.1 999 Odd\r\ncontent-type: text/plain\r\ncontent-length: 2\r\n\r\nok",
        );
      });
    });
    await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
    const rawPort = (raw.address() as AddressInfo).port;
    try {
      const pinned = createPinnedFetch(
        createSafeLookup(() => false, rebindingLookup),
      );
      await expect(
        pinned(`http://models.example:${rawPort}/v1`),
      ).rejects.toThrow(/ugyldig/);
    } finally {
      await new Promise<void>((resolve) => raw.close(() => resolve()));
    }
  });
});
