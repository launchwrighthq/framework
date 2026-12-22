/** @jsxImportSource solid-js */
import { createMemo, type JSX } from 'solid-js';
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
  class?: string;
}

/** A QR code as one SVG image: dark modules on a white square in both colour modes, as a scanner needs. */
export function QrCode(props: QrCodeProps): JSX.Element {
  const k = useKitClass('qr');
  const shape = createMemo(() => qrShape(props.value, props.level ?? 'M'));
  return (
    <svg
      role="img"
      aria-label={props.label}
      viewBox={shape().viewBox}
      width={props.size ?? 192}
      height={props.size ?? 192}
      shape-rendering="crispEdges"
      class={cx(k('root'), props.class)}
    >
      <rect width={shape().size} height={shape().size} fill="#fff" />
      <path d={shape().path} fill="#000" />
    </svg>
  );
}
