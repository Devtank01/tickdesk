declare module "lzma" {
  export interface LzmaDecompressor {
    decompress(
      data: Uint8Array | number[] | Buffer,
      onFinish: (result: Uint8Array | number[] | string | null, error?: unknown) => void
    ): void;
    compress(
      data: Uint8Array | number[] | Buffer | string,
      mode: number,
      onFinish: (result: Uint8Array | number[] | null, error?: unknown) => void
    ): void;
  }
  export const LZMA: LzmaDecompressor;
  export function decompress(
    data: Uint8Array | number[] | Buffer,
    onFinish: (result: Uint8Array | number[] | string | null, error?: unknown) => void
  ): void;
  export default LZMA;
}
