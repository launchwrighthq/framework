// The QR code of a TOTP setup, from the `otpauth://` URI, with `qrcode-generator` (MIT, no
// dependencies). The screens draw it as one SVG path, so it needs no canvas and no image request.
import qrcode from 'qrcode-generator';

/** The modules of a QR code: `size` by `size`, true for a dark module. */
export interface QrMatrix {
  size: number;
  dark(row: number, col: number): boolean;
}

/** The QR code of `text`: byte mode, error correction M, the smallest version that holds it. */
export function qrMatrix(text: string): QrMatrix {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  return { size, dark: (row, col) => qr.isDark(row, col) };
}

/**
 * The SVG of a QR code: the `viewBox` with a 4-module quiet zone and one path of unit squares.
 * The screens draw it dark on a white square in both colour modes, because a scanner needs dark on light.
 */
export function qrSvg(text: string): { viewBox: string; path: string; size: number } {
  const m = qrMatrix(text);
  const quiet = 4;
  const parts: string[] = [];
  for (let row = 0; row < m.size; row += 1) {
    for (let col = 0; col < m.size; col += 1) {
      if (m.dark(row, col)) parts.push(`M${col + quiet} ${row + quiet}h1v1h-1z`);
    }
  }
  const full = m.size + quiet * 2;
  return { viewBox: `0 0 ${full} ${full}`, path: parts.join(''), size: full };
}
