import { afterEach, expect, it, vi } from "vitest";
import { seedDemo } from "./seed-demo";
import { captureTimewren } from "./timewren";

vi.mock("./seed-demo", () => ({ seedDemo: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each(["localhost", "127.0.0.1"])(
  "accepts the local screenshot server at %s",
  async (host) => {
    vi.stubEnv("SCREENSHOT_BASE_URL", `http://${host}:12345`);
    const seedError = new Error("Stop before launching the browser");
    vi.mocked(seedDemo).mockRejectedValueOnce(seedError);

    await expect(captureTimewren()).rejects.toThrow(seedError.message);
  },
);

it.each(["example.com", "localhost.example.com"])(
  "rejects %s before seeding the demo",
  async (host) => {
    vi.stubEnv("SCREENSHOT_BASE_URL", `http://${host}:12345`);
    await expect(captureTimewren()).rejects.toThrow("Capture only accepts");
    expect(seedDemo).not.toHaveBeenCalled();
  },
);
