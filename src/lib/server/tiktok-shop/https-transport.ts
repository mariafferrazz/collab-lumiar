import "server-only";

import https from "node:https";
import { Readable } from "node:stream";

// Next.js traces the entire global fetch URL, including its query string.
// The token API requires app_secret in the query, so send directly over TLS.
export const sendHttps: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const body = request.body
    ? Buffer.from(await request.arrayBuffer())
    : undefined;
  request.signal.throwIfAborted();
  const headers = Object.fromEntries(request.headers);
  headers["accept-encoding"] = "identity";
  if (body) headers["content-length"] = String(body.byteLength);

  return new Promise<Response>((resolve, reject) => {
    const outgoing = https.request(
      request.url,
      { method: request.method, headers, signal: request.signal },
      (incoming) => {
        const status = incoming.statusCode ?? 502;
        const responseHeaders = new Headers();
        for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
          responseHeaders.append(
            incoming.rawHeaders[index],
            incoming.rawHeaders[index + 1],
          );
        }
        const isBodyless = status === 204 || status === 205 || status === 304;
        if (isBodyless) incoming.resume();
        resolve(
          new Response(
            isBodyless ? null : (Readable.toWeb(incoming) as ReadableStream),
            { status, headers: responseHeaders },
          ),
        );
      },
    );
    outgoing.once("error", reject);
    outgoing.end(body);
  });
};
