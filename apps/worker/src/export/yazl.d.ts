declare module "yazl" {
  import type { Readable } from "node:stream";

  export class ZipFile {
    readonly outputStream: Readable;
    addReadStream(stream: Readable, path: string, options?: { compress?: boolean }): void;
    addReadStreamLazy(
      path: string, options: { compress?: boolean }, open: (callback: (error: Error | null, stream: Readable) => void) => void,
    ): void;
    end(): void;
    on(event: "error", listener: (error: Error) => void): this;
  }
}
