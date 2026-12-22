/** @jsxImportSource react */
import { type ReactNode, useMemo } from 'react';
import { type QrLevel, qrShape } from '../../services/qr.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/qr.css';

export { type QrLevel, type QrShape, qrShape } from '../../services/qr.mts';

export interface QrCodeProps {
  /** The text that the code holds, for example an `otpauth://` URI or a link. */
  value: string;
  /** The accessible name of the image. */
  label: string;
  /** The side in CSS pixels. Default 192. */
  size?: number;
  /** The error correction level. Default `M`. */
  level?: QrLevel;
  className?: string;
}

/** A QR code as one SVG image: dark modules on a white square in both colour modes, as a scanner needs. */
export function QrCode({ value, label, size = 192, level = 'M', className }: QrCodeProps): ReactNode {
  const k = useKitClass('qr');
  const shape = useMemo(() => qrShape(value, level), [value, level]);
  return (
    <svg role="img" aria-label={label} viewBox={shape.viewBox} width={size} height={size} shapeRendering="crispEdges" className={cx(k('root'), className)}>
      <rect width={shape.size} height={shape.size} fill="#fff" />
      <path d={shape.path} fill="#000" />
    </svg>
  );
}
