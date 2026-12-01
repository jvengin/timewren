import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { middleware } from "../../src/middleware";
import { checkCloudResponses } from "./check-cloud";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function withCloudServer(
  check: (base: string, requests: string[]) => Promise<void>,
  override?: {
    path: string;
    status: number;
    body?: string;
    stall?: "headers" | "body";
  },
) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(`${request.headers.host}${request.url}`);
    if (override && request.url === override.path) {
      if (override.stall === "headers") return;
      response.writeHead(override.status, { location: "/unexpected" });
      if (override.stall === "body") {
        response.write("partial response");
        return;
      }
      response.end(override.body);
    } else if (request.url === "/llms.txt") {
      response.writeHead(200).end("# TimeTrack (timetrack.dk)");
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "localhost", resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("No Cloud test server port");
    await check(`http://localhost:${address.port}`, requests);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it.each(["headers", "body"] as const)(
  "times out when the local Cloud response stalls on %s",
  async (stall) => {
    await withCloudServer(
      async (base, requests) => {
        await expect(checkCloudResponses(base, 250)).rejects.toThrow(
          "Cloud host timed out after 250 ms for /docs",
        );
        expect(requests).toEqual(["timetrack.dk/docs"]);
      },
      { path: "/docs", status: 404, stall },
    );
  },
  2000,
);

it("checks the local Cloud routes directly when Node enables an HTTP proxy", async () => {
  await withCloudServer(async (base, requests) => {
    const proxy = new URL(base);
    proxy.hostname = "127.0.0.1";
    await promisify(execFile)(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        'import { checkCloudResponses } from "./scripts/screenshots/check-cloud.ts"; await checkCloudResponses(process.argv[1]);',
        base,
      ],
      {
        env: {
          ...process.env,
          NODE_USE_ENV_PROXY: "1",
          HTTP_PROXY: proxy.href,
          http_proxy: proxy.href,
          NO_PROXY: "127.0.0.1",
          no_proxy: "127.0.0.1",
        },
        timeout: 5000,
      },
    );
    expect(requests).toEqual([
      "timetrack.dk/docs",
      "timetrack.dk/llms.txt",
      "timetrack.dk/install.sh",
    ]);
  });
});

it("rejects Cloud redirects without requesting the destination", async () => {
  await withCloudServer(
    async (base, requests) => {
      await expect(checkCloudResponses(base)).rejects.toThrow(
        "Cloud host must return 404 for /docs, got 302",
      );
      expect(requests).toEqual(["timetrack.dk/docs"]);
    },
    { path: "/docs", status: 302 },
  );
});

it.each(["/docs", "/llms.txt", "/install.sh"])(
  "rejects TimeWren content served directly at %s",
  async (path) => {
    await withCloudServer(
      async (base) => {
        await expect(checkCloudResponses(base)).rejects.toThrow(
          path === "/llms.txt"
            ? "Unexpected Cloud content for /llms.txt"
            : `Cloud host must return 404 for ${path}, got 200`,
        );
      },
      { path, status: 200, body: "TimeWren" },
    );
  },
);

it.each(["/docs", "/llms.txt", "/install.sh"])(
  "does not route %s to TimeWren on the Cloud host",
  (path) => {
    vi.stubEnv("MULTIBRAND_ENABLED", "1");
    vi.stubEnv("NEXT_PUBLIC_BRAND", "timetrack");
    const response = middleware(
      new NextRequest(`https://timetrack.dk${path}`, {
        headers: { host: "timetrack.dk" },
      }),
    );
    expect(response.headers.get("x-middleware-request-x-brand")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite") ?? "").not.toContain(
      "timewren-site",
    );
  },
);
