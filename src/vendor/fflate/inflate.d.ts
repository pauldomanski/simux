/* The types of ./inflate.js, fflate 0.8.3's raw DEFLATE inflate (MIT, ./LICENSE), as its own declarations give them. */

/** Options for decompressing DEFLATE data. */
export interface InflateOptions {
  /**
   * The buffer into which to write the decompressed data. Saves memory if you know the decompressed size in advance.
   *
   * Note that if the decompression result is larger than the size of this buffer, it will be truncated to fit.
   */
  out?: Uint8Array;
  /** The dictionary used to compress the original data. If no dictionary was used during compression, this option has
   *  no effect. */
  dictionary?: Uint8Array;
}

/** Codes for errors generated within this library. */
export declare const FlateErrorCode: Readonly<Record<string, number>>;

/**
 * Expands DEFLATE data with no wrapper
 * @param data The data to decompress
 * @param opts The decompression options
 * @returns The decompressed version of the data
 */
export declare function inflateSync(data: Uint8Array, opts?: InflateOptions): Uint8Array;
