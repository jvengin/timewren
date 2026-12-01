import { get, type IncomingMessage } from "node:http";
import { text } from "node:stream/consumers";

export async function checkCloudResponses(base: string, timeoutMs = 120_000) {
  for (const path of ["/docs", "/llms.txt", "/install.sh"]) {
    const signal = AbortSignal.timeout(timeoutMs);
    const { statusCode, body } = await new Promise<IncomingMessage>(
      (resolve, reject) => {
        get(
          new URL(path, base),
          // A one-off agent keeps this loopback check off the process-wide proxy.
          { agent: false, headers: { host: "timetrack.dk" }, signal },
          resolve,
        ).once("error", reject);
      },
    )
      .then(async (response) => ({
        statusCode: response.statusCode,
        body: await text(response),
      }))
      .catch((error) => {
        if (signal.aborted) {
          throw new Error(
            `Cloud host timed out after ${timeoutMs} ms for ${path}`,
            {
              cause: error,
            },
          );
        }
        throw error;
      });
    const status = path === "/llms.txt" ? 200 : 404;
    if (statusCode !== status)
      throw new Error(
        `Cloud host must return ${status} for ${path}, got ${statusCode}`,
      );
    if (
      path === "/llms.txt" &&
      (/timewren/i.test(body) || !body.startsWith("# TimeTrack (timetrack.dk)"))
    )
      throw new Error(`Unexpected Cloud content for ${path}`);
  }
}
