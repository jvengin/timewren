import { ChildProcess, spawn } from "node:child_process";
import { expect, it, vi } from "vitest";
import { startLocalNext } from "./run-local";

vi.mock("node:child_process", { spy: true });

it.each(["timetrack", "timewren"] as const)(
  "starts the %s dev server with the same localhost origin used for requests",
  (brand) => {
    vi.mocked(spawn).mockImplementationOnce(() => new ChildProcess());
    const { baseUrl } = startLocalNext(
      brand,
      12345,
      "postgres://127.0.0.1/timewren_screenshots",
    );

    expect(baseUrl).toBe("http://localhost:12345");

    expect(spawn).toHaveBeenLastCalledWith(
      "node_modules/.bin/next",
      ["dev", "--hostname", "localhost", "--port", "12345"],
      expect.objectContaining({
        env: expect.objectContaining({
          NEXT_PUBLIC_APP_URL: "http://localhost:12345",
          NEXT_PUBLIC_BRAND: brand,
          MULTIBRAND_ENABLED: brand === "timetrack" ? "1" : "0",
        }),
      }),
    );
  },
);
