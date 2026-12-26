// Minimal QR Code encoder (byte mode, error correction level M, versions 1–10).

const LEVEL_M = {
  1: [10, 1, 16, 0, 0],
  2: [16, 1, 28, 0, 0],
  3: [26, 1, 44, 0, 0],
  4: [18, 2, 32, 0, 0],
  5: [24, 2, 43, 0, 0],
  6: [16, 4, 27, 0, 0],
  7: [18, 4, 31, 0, 0],
  8: [22, 2, 38, 2, 39],
  9: [22, 3, 36, 2, 37],
  10: [26, 4, 43, 1, 44],
};

const ALIGN = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

function gfMul(a, b) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    if ((b >>> i) & 1) z ^= a;
  }
  return z & 0xff;
}

function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    for (let i = 0; i < result.length; i++) result[i] ^= gfMul(divisor[i], factor);
  }
  return result;
}

function getBit(value, index) {
  return (value >>> index) & 1;
}

function chooseVersion(byteLength) {
  for (let v = 1; v <= 10; v++) {
    const [, b1, d1, b2, d2] = LEVEL_M[v];
    const capacity = b1 * d1 + b2 * d2;
    const countBits = v < 10 ? 8 : 16;
    if (4 + countBits + byteLength * 8 <= capacity * 8) return v;
  }
  throw new RangeError("二维码内容过长");
}

function buildCodewords(bytes, version) {
  const [ecPerBlock, b1, d1, b2, d2] = LEVEL_M[version];
  const countBits = version < 10 ? 8 : 16;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, countBits);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = (b1 * d1 + b2 * d2) * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    data.push(value);
  }
  const padBytes = [0xec, 0x11];
  let padIndex = 0;
  while (data.length < b1 * d1 + b2 * d2) data.push(padBytes[padIndex++ % 2]);

  const blocks = [];
  let offset = 0;
  for (let i = 0; i < b1; i++) {
    const block = data.slice(offset, offset + d1);
    offset += d1;
    blocks.push(block);
  }
  for (let i = 0; i < b2; i++) {
    const block = data.slice(offset, offset + d2);
    offset += d2;
    blocks.push(block);
  }
  const divisor = rsDivisor(ecPerBlock);
  const eccBlocks = blocks.map((block) => rsRemainder(block, divisor));

  const result = [];
  const maxData = Math.max(d1, d2);
  for (let i = 0; i < maxData; i++) {
    for (const block of blocks) if (i < block.length) result.push(block[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ecc of eccBlocks) result.push(ecc[i]);
  }
  return result;
}

function buildMatrix(version, codewords) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFunction = (row, col, dark) => {
    if (row < 0 || row >= size || col < 0 || col >= size) return;
    modules[row][col] = dark;
    isFunction[row][col] = true;
  };

  const drawFinder = (row, col) => {
    for (let dr = -4; dr <= 4; dr++) {
      for (let dc = -4; dc <= 4; dc++) {
        const dist = Math.max(Math.abs(dr), Math.abs(dc));
        setFunction(row + dr, col + dc, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(3, size - 4);
  drawFinder(size - 4, 3);

  for (let i = 8; i < size - 8; i++) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }

  const centers = ALIGN[version];
  for (const r of centers) {
    for (const c of centers) {
      if ((r === 6 && c === 6) || (r === 6 && c === centers[centers.length - 1]) || (r === centers[centers.length - 1] && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunction(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }
  setFunction(4 * version + 9, 8, true);

  const drawFormatBits = (mask) => {
    const data = mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) setFunction(i, 8, Boolean(getBit(bits, i)));
    setFunction(7, 8, Boolean(getBit(bits, 6)));
    setFunction(8, 8, Boolean(getBit(bits, 7)));
    setFunction(8, 7, Boolean(getBit(bits, 8)));
    for (let i = 9; i < 15; i++) setFunction(8, 14 - i, Boolean(getBit(bits, i)));
    for (let i = 0; i < 8; i++) setFunction(8, size - 1 - i, Boolean(getBit(bits, i)));
    for (let i = 8; i < 15; i++) setFunction(size - 15 + i, 8, Boolean(getBit(bits, i)));
    setFunction(size - 8, 8, true);
  };

  const drawVersionBits = () => {
    if (version < 7) return;
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = Boolean(getBit(bits, i));
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(b, a, bit);
      setFunction(a, b, bit);
    }
  };

  drawFormatBits(0);
  drawVersionBits();

  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunction[row][col]) {
          let dark = false;
          if (bitIndex < totalBits) {
            dark = Boolean((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1);
          }
          modules[row][col] = dark;
          bitIndex++;
        }
      }
    }
  }

  const maskFn = (mask, row, col) => {
    switch (mask) {
      case 0: return (row + col) % 2 === 0;
      case 1: return row % 2 === 0;
      case 2: return col % 3 === 0;
      case 3: return (row + col) % 3 === 0;
      case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
      case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
      case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
      default: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    }
  };

  const applyMask = (matrix, mask) => {
    const out = matrix.map((r) => r.slice());
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (!isFunction[row][col] && maskFn(mask, row, col)) out[row][col] = !out[row][col];
      }
    }
    return out;
  };

  const penalty = (matrix) => {
    let score = 0;
    for (let row = 0; row < size; row++) {
      let run = 1;
      for (let col = 1; col < size; col++) {
        if (matrix[row][col] === matrix[row][col - 1]) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
      if (run >= 5) score += run - 2;
    }
    for (let col = 0; col < size; col++) {
      let run = 1;
      for (let row = 1; row < size; row++) {
        if (matrix[row][col] === matrix[row - 1][col]) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
      if (run >= 5) score += run - 2;
    }
    for (let row = 0; row < size - 1; row++) {
      for (let col = 0; col < size - 1; col++) {
        const v = matrix[row][col];
        if (v === matrix[row][col + 1] && v === matrix[row + 1][col] && v === matrix[row + 1][col + 1]) score += 3;
      }
    }
    const pattern1 = [true, false, true, true, true, false, true, false, false, false, false];
    const pattern2 = pattern1.slice().reverse();
    const matches = (get) => {
      let count = 0;
      for (let i = 0; i <= size - 11; i++) {
        let ok1 = true;
        let ok2 = true;
        for (let j = 0; j < 11; j++) {
          const v = get(i + j);
          if (v !== pattern1[j]) ok1 = false;
          if (v !== pattern2[j]) ok2 = false;
          if (!ok1 && !ok2) break;
        }
        if (ok1) count++;
        if (ok2) count++;
      }
      return count;
    };
    for (let row = 0; row < size; row++) score += 40 * matches((i) => matrix[row][i]);
    for (let col = 0; col < size; col++) score += 40 * matches((i) => matrix[i][col]);
    let dark = 0;
    for (const row of matrix) for (const v of row) if (v) dark++;
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  };

  let bestMask = 0;
  let bestMatrix = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = applyMask(modules, mask);
    const score = penalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }
  drawFormatBits(bestMask);
  return applyMask(modules, bestMask);
}

export function encodeQr(text) {
  const bytes = Array.from(new TextEncoder().encode(String(text)));
  const version = chooseVersion(bytes.length);
  const codewords = buildCodewords(bytes, version);
  const matrix = buildMatrix(version, codewords);
  return { size: matrix.length, modules: matrix };
}

export function qrSvg(text, { margin = 4, dark = "#080a12", light = "#ffffff" } = {}) {
  const { size, modules } = encodeQr(text);
  const total = size + margin * 2;
  let path = "";
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (modules[row][col]) path += `M${col + margin},${row + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${light}"/><path d="${path}" fill="${dark}"/></svg>`;
}
