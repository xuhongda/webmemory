import qrcode from 'qrcode-generator';

/** 二维码四周必须留出的静区（模块数），不足会导致手机扫不出来。 */
export const QR_QUIET_ZONE_MODULES = 4;
/** 弹层里二维码的最大边长（CSS 像素），超出后手机一样扫得动，但会挤占文字空间。 */
export const QR_MAX_CSS_SIZE = 320;

export interface QrMatrix {
  moduleCount: number;
  rows: boolean[][];
}

export interface QrLayout {
  /** 单个模块的 CSS 像素（取整，避免边缘发虚）。 */
  cell: number;
  /** 含静区的画布边长（CSS 像素）。 */
  cssSize: number;
}

/**
 * qrcode-generator 默认按 charCodeAt & 0xff 取字节，中文等非 ASCII 字符会被截断。
 * 先转成 UTF-8 字节再以 latin1 字符串喂进去，保证编码内容与原始链接逐字节一致。
 */
function toUtf8ByteString(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]!);
  return out;
}

/** 生成二维码模块矩阵；内容超长或编码失败时返回 null，由调用方回退到“复制链接”。 */
export function encodeQrMatrix(text: string, level: 'L' | 'M' | 'Q' | 'H' = 'M'): QrMatrix | null {
  const content = text?.trim();
  if (!content) return null;

  try {
    const qr = qrcode(0, level);
    qr.addData(toUtf8ByteString(content), 'Byte');
    qr.make();

    const moduleCount = qr.getModuleCount();
    const rows: boolean[][] = [];
    for (let row = 0; row < moduleCount; row += 1) {
      const cells: boolean[] = [];
      for (let col = 0; col < moduleCount; col += 1) cells.push(qr.isDark(row, col));
      rows.push(cells);
    }
    return { moduleCount, rows };
  } catch {
    return null;
  }
}

/** 让每个模块落在整数像素上：模块越多，画布越大，但单模块不小于 2px。 */
export function computeQrLayout(moduleCount: number, maxSize = QR_MAX_CSS_SIZE): QrLayout {
  const side = Math.max(1, Math.floor(moduleCount)) + QR_QUIET_ZONE_MODULES * 2;
  const cell = Math.max(2, Math.floor(maxSize / side));
  return { cell, cssSize: cell * side };
}
