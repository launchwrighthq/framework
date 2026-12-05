// The QR code of the kits, with `qrcode-generator` (MIT, no dependencies). The kits draw it as
// one SVG path, so it needs no canvas and no image request.
import qrcode from 'qrcode-generator';

/** The error correction levels of a QR code: about 7, 15, 25 and 30 percent of the code. */
export type QrLevel = 'L' | 'M' | 'Q' | 'H';

/** The SVG parts of a QR code: the `viewBox`, one path of unit squares, and the side in modules. */
export interface QrShape {
  viewBox: string;
  path: string;
  size: number;
}

/**
 * The QR code of `text` in byte mode, at the smallest version that holds it. The shape has a
 * 4-module quiet zone, which a scanner needs.
 */
export function qrShape(text: string, level: QrLevel = 'M'): QrShape {
  const qr = qrcode(0, level);
  qr.addData(text, 'Byte');
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4;
  const parts: string[] = [];
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) parts.push(`M${col + quiet} ${row + quiet}h1v1h-1z`);
    }
  }
  const size = count + quiet * 2;
  return { viewBox: `0 0 ${size} ${size}`, path: parts.join(''), size };
}
