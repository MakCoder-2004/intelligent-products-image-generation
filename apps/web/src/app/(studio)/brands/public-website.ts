import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { request as requestHttp, type IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import ipaddr from "ipaddr.js";
import { z } from "zod";

export const websiteInputSchema = z.string().trim().min(1).max(2048);

export function publicWebsiteUrl(value: string, base?: URL) {
  const input = websiteInputSchema.parse(value);
  const url = new URL(
    base || /^[a-z][\w+.-]*:\/\//i.test(input) ? input : `https://${input}`,
    base,
  );
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    !host.includes(".") ||
    isIP(host) ||
    /(?:^|\.)(?:localhost|local|internal|test|example|invalid|onion|home\.arpa)$/i.test(host)
  )
    throw new Error("A public HTTP website is required");
  url.hash = "";
  return url;
}

export function isPublicAddress(value: string) {
  if (!ipaddr.isValid(value)) return false;
  const address = ipaddr.process(value);
  return (
    address.range() === "unicast" &&
    (address instanceof ipaddr.IPv4 || address.match(ipaddr.IPv6.parse("2000::"), 3))
  );
}

const contentTypes = {
  page: ["text/html", "application/xhtml+xml"],
  style: ["text/css"],
  logo: ["image/png", "image/jpeg", "image/webp", "image/avif", "image/gif", "image/svg+xml"],
} as const;
const responseLimits = { page: 1024 * 1024, style: 192 * 1024, logo: 512 * 1024 };
type Purpose = keyof typeof contentTypes;

async function connect(url: URL, purpose: Purpose, signal: AbortSignal) {
  signal.throwIfAborted();
  const addresses = await new Promise<LookupAddress[]>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    void lookup(url.hostname, { all: true })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", stop));
  });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("Website has a non-public address");
  }
  const selected = addresses.find(({ family }) => family === 4) ?? addresses[0];
  return new Promise<IncomingMessage>((resolve, reject) => {
    const request = url.protocol === "https:" ? requestHttps : requestHttp;
    const socketRequest = request(
      url,
      {
        agent: false,
        signal,
        family: selected.family,
        autoSelectFamily: false,
        // Preserve the hostname for Host and TLS certificate checks. Connect only to the validated address.
        lookup: (_host, _options, callback) => callback(null, selected.address, selected.family),
        headers: {
          accept: contentTypes[purpose].join(", "),
          "accept-encoding": "identity",
          "user-agent": "ShowcaseStudio/1.0 (brand kit importer)",
        },
      },
      resolve,
    );
    socketRequest.once("error", reject);
    socketRequest.end();
  });
}

async function readBody(response: IncomingMessage, limit: number) {
  const encoding = response.headers["content-encoding"];
  const decoder =
    encoding === "gzip"
      ? createGunzip()
      : encoding === "br"
        ? createBrotliDecompress()
        : encoding === "deflate"
          ? createInflate()
          : undefined;
  if (!decoder && encoding && encoding !== "identity") throw new Error("Unsupported encoding");
  if (Number(response.headers["content-length"]) > limit) throw new Error("Response too large");
  if (decoder) response.once("error", (error) => decoder.destroy(error));
  const source = decoder ? response.pipe(decoder) : response;
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of source) {
      size += chunk.length;
      if (size > limit) throw new Error("Response too large");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } finally {
    decoder?.destroy();
  }
}

export async function readPublicWebsite(initial: URL, purpose: Purpose, signal: AbortSignal) {
  let url = publicWebsiteUrl(initial.href);
  for (let redirects = 0; redirects <= 4; redirects++) {
    const response = await connect(url, purpose, signal);
    try {
      if (
        [301, 302, 303, 307, 308].includes(response.statusCode ?? 0) &&
        response.headers.location
      ) {
        url = publicWebsiteUrl(response.headers.location, url);
        continue;
      }
      const mime = response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
      if (
        response.statusCode !== 200 ||
        !mime ||
        !(contentTypes[purpose] as readonly string[]).includes(mime)
      ) {
        throw new Error("Unexpected website response");
      }
      const bytes = await readBody(response, responseLimits[purpose]);
      return { url, bytes, mime };
    } finally {
      response.destroy();
    }
  }
  throw new Error("Too many redirects");
}
