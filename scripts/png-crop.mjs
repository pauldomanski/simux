#!/usr/bin/env node
// Crop and nearest neighbour zoom, for looking at a residual by eye.
// usage: node scripts/png-crop.mjs in.png out.png x y w h zoom
import fs from 'node:fs';
import { decodePNG, encodePNG } from './png.mjs';

const [, , inFile, outFile, X, Y, W, H, Z] = process.argv;
const x0 = +X, y0 = +Y, w = +W, h = +H, z = +(Z ?? 4);
const src = decodePNG(fs.readFileSync(inFile));
const out = Buffer.alloc(w * z * h * z * 3);
for (let y = 0; y < h * z; y++) {
  for (let x = 0; x < w * z; x++) {
    const sx = Math.min(src.w - 1, x0 + Math.floor(x / z));
    const sy = Math.min(src.h - 1, y0 + Math.floor(y / z));
    const s = (sy * src.w + sx) * 3, d = (y * w * z + x) * 3;
    out[d] = src.data[s]; out[d + 1] = src.data[s + 1]; out[d + 2] = src.data[s + 2];
  }
}
fs.writeFileSync(outFile, encodePNG({ w: w * z, h: h * z, data: out }));
