/**
 * Zero-dependency offline ISO/IEC 18004 QR Code SVG generator (Versions 1-6, Byte mode, EC Level L)
 * + Rescue Pass payload formatter for printable field waybills.
 */

const QR_VERSIONS = [
  { version: 1, size: 21, dataBytes: 19, ecPerBlock: 7, blocks: 1, align: [] },
  { version: 2, size: 25, dataBytes: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  { version: 3, size: 29, dataBytes: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  { version: 4, size: 33, dataBytes: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  { version: 5, size: 37, dataBytes: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  { version: 6, size: 41, dataBytes: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] }
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const work = new Uint8Array(data.length + ecCount);
  work.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const factor = work[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      work[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return Array.from(work.slice(data.length));
}

function toUtf8Bytes(text) {
  if (typeof TextEncoder !== "undefined") {
    return Array.from(new TextEncoder().encode(String(text || "")));
  }
  return Array.from(unescape(encodeURIComponent(String(text || ""))), (ch) => ch.charCodeAt(0));
}

function formatBits(mask) {
  // Error correction Level L = 01 (binary)
  const data = (1 << 3) | (mask & 7);
  let d = data << 10;
  for (let shift = 4; shift >= 0; shift--) {
    if (d & (1 << (shift + 10))) {
      d ^= 0x537 << shift;
    }
  }
  return ((data << 10) | d) ^ 0x5412;
}

function applyMaskPattern(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function scorePenalty(modules) {
  const size = modules.length;
  let score = 0;
  // N1: horizontal & vertical runs >= 5
  for (let r = 0; r < size; r++) {
    let runH = 1;
    let runV = 1;
    for (let c = 1; c < size; c++) {
      if (modules[r][c] === modules[r][c - 1]) runH++;
      else {
        if (runH >= 5) score += 3 + (runH - 5);
        runH = 1;
      }
      if (modules[c][r] === modules[c - 1][r]) runV++;
      else {
        if (runV >= 5) score += 3 + (runV - 5);
        runV = 1;
      }
    }
    if (runH >= 5) score += 3 + (runH - 5);
    if (runV >= 5) score += 3 + (runV - 5);
  }
  // N2: 2x2 uniform blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }
  // N4: dark ratio balance
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) if (modules[r][c]) dark++;
  }
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function buildRescuePassPayload(ticket) {
  const id = String(ticket?.id || "RR-0000").trim();
  const sector = String(ticket?.area || "Sector").trim().replace(/#/g, "-").slice(0, 24);
  const unit = String(ticket?.assignedResourceId || "PENDING").trim().replace(/#/g, "-").slice(0, 16);
  const people = Math.max(1, Number(ticket?.householdSize || 1));
  return `RRPASS#${id}#${sector}#${unit}#${people}`;
}

export function encodeQrMatrix(text) {
  let bytes = toUtf8Bytes(text);
  // Capacity max for V6-L (134 byte-mode payload bytes)
  if (bytes.length > 134) bytes = bytes.slice(0, 134);

  const spec = QR_VERSIONS.find((v) => bytes.length + 2 <= v.dataBytes) || QR_VERSIONS[QR_VERSIONS.length - 1];
  const bits = [];
  const pushBits = (val, width) => {
    for (let i = width - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  // Byte mode indicator (0100) + 8-bit length (valid for versions 1-9)
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = spec.dataBytes * 8;
  const term = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCodewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let cw = 0;
    for (let j = 0; j < 8; j++) cw = (cw << 1) | bits[i + j];
    dataCodewords.push(cw);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataCodewords.length < spec.dataBytes) {
    dataCodewords.push(padBytes[padIdx % 2]);
    padIdx++;
  }

  // Split into blocks & compute Reed-Solomon EC codewords
  const blockSize = Math.floor(spec.dataBytes / spec.blocks);
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = dataCodewords.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, spec.ecPerBlock));
  }

  const finalCodewords = [];
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < spec.blocks; b++) finalCodewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) finalCodewords.push(ecBlocks[b][i]);
  }

  const size = spec.size;
  const baseModules = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));

  const setFinder = (topRow, leftCol) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = topRow + dr;
        const c = leftCol + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6);
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        baseModules[r][c] = inOuter || inCore;
        reserved[r][c] = true;
      }
    }
  };

  setFinder(0, 0);
  setFinder(0, size - 7);
  setFinder(size - 7, 0);

  // Timing strips
  for (let i = 8; i < size - 8; i++) {
    baseModules[6][i] = i % 2 === 0;
    reserved[6][i] = true;
    baseModules[i][6] = i % 2 === 0;
    reserved[i][6] = true;
  }

  // Alignment patterns (versions 2+)
  for (const r0 of spec.align) {
    for (const c0 of spec.align) {
      if ((r0 <= 8 && c0 <= 8) || (r0 <= 8 && c0 >= size - 9) || (r0 >= size - 9 && c0 <= 8)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          baseModules[r][c] = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          reserved[r][c] = true;
        }
      }
    }
  }

  // Reserve format info cells & dark module
  const formatCoordsA = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  const formatCoordsB = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
    [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5],
    [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
  ];
  for (const [r, c] of [...formatCoordsA, ...formatCoordsB]) reserved[r][c] = true;
  baseModules[size - 8][8] = true;
  reserved[size - 8][8] = true;

  // Place data bits in zig-zag scan
  const streamBits = [];
  for (const cw of finalCodewords) {
    for (let i = 7; i >= 0; i--) streamBits.push((cw >> i) & 1);
  }
  let bitIndex = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (reserved[r][c]) continue;
        baseModules[r][c] = bitIndex < streamBits.length ? Boolean(streamBits[bitIndex]) : false;
        bitIndex++;
      }
    }
    upward = !upward;
  }

  // Try all 8 masks and choose lowest penalty
  let bestMatrix = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row) => row.slice());
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r][c] && applyMaskPattern(mask, r, c)) {
          candidate[r][c] = !candidate[r][c];
        }
      }
    }
    const fmt = formatBits(mask);
    for (let i = 0; i < 15; i++) {
      const dark = Boolean((fmt >> (14 - i)) & 1);
      const [ra, ca] = formatCoordsA[i];
      const [rb, cb] = formatCoordsB[i];
      candidate[ra][ca] = dark;
      candidate[rb][cb] = dark;
    }
    const pen = scorePenalty(candidate);
    if (pen < bestScore) {
      bestScore = pen;
      bestMatrix = candidate;
    }
  }

  return bestMatrix;
}

export function renderQrSvgMarkup(text, sizePx = 196) {
  const matrix = encodeQrMatrix(text);
  const count = matrix.length;
  const margin = 4;
  const vb = count + margin * 2;
  const rects = [];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (matrix[r][c]) {
        rects.push(`<rect x="${c + margin}" y="${r + margin}" width="1" height="1" fill="#0B1324"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges" role="img" aria-label="Offline verification QR code">${`<rect width="${vb}" height="${vb}" fill="#FFFFFF" rx="2"/>`}${rects.join("")}</svg>`;
}
