/** @jsxImportSource react */
// The welcome art of a bot request: automatic, a brand art of the product ("Brand art 1" to "Brand
// art n" from `GET /bots/brand-arts`), or an upload. A picture goes through a 16:9 crop with a zoom
// and is saved at 1280 by 720; a video is an MP4. The limits match the checks of the upload route,
// which refuses the same files.
import { useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button, Dialog, Input, Select } from '@launchwrighthq/ui/react';
import { type ChangeEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { BOT_REFUSALS, type BotWire } from './bot-parts.tsx';
import { usePartnerScope } from './scope.tsx';

type StoredArt = NonNullable<BotWire['art']>;

export const ART_LIMITS = {
  width: 1280,
  height: 720,
  photoBytes: 5 * 1024 * 1024,
  videoBytes: 20 * 1024 * 1024,
  videoSeconds: 60,
  photoTypes: ['image/jpeg', 'image/png', 'image/webp'],
  videoTypes: ['video/mp4'],
} as const;

/** The art that the form holds: the stored art and, for an upload, the picture to show. */
export interface ArtChoice {
  art: StoredArt | null;
  /** An address of the uploaded file for the preview, or null. */
  preview: string | null;
  fileName: string | null;
}

export const AUTO_ART: ArtChoice = { art: null, preview: null, fileName: null };

/** The refusal of a picked file before any upload, or null when it may go on. */
export function fileRefusal(file: Pick<File, 'type' | 'size'>): string | null {
  const photo = (ART_LIMITS.photoTypes as readonly string[]).includes(file.type);
  const video = (ART_LIMITS.videoTypes as readonly string[]).includes(file.type);
  if (!photo && !video) return 'Pick a JPEG, PNG or WebP picture, or an MP4 video.';
  if (photo && file.size > ART_LIMITS.photoBytes) return 'The picture is larger than 5 MB.';
  if (video && file.size > ART_LIMITS.videoBytes) return 'The video is larger than 20 MB.';
  return null;
}

/** The part of a picture that a 16:9 frame at a zoom of 1 or more keeps, centred. */
export function cropRect(width: number, height: number, zoom: number): { sx: number; sy: number; sw: number; sh: number } {
  const aspect = ART_LIMITS.width / ART_LIMITS.height;
  const fitW = Math.min(width, height * aspect);
  const sw = fitW / Math.max(1, zoom);
  const sh = sw / aspect;
  return { sx: (width - sw) / 2, sy: (height - sh) / 2, sw, sh };
}

/** The length of a video in seconds, or null when the browser cannot read it. */
function videoSeconds(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => resolve(v.duration);
    v.onerror = () => resolve(null);
    v.src = url;
  });
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
}

/** The 16:9 crop of a picture, with a zoom slider. Apply gives the 1280 by 720 JPEG. */
function CropDialog({ src, onApply, onClose }: { src: string; onApply: (blob: Blob) => void; onClose: () => void }): ReactNode {
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const img = useRef<HTMLImageElement>(null);
  const apply = async (): Promise<void> => {
    const image = img.current;
    const canvas = document.createElement('canvas');
    canvas.width = ART_LIMITS.width;
    canvas.height = ART_LIMITS.height;
    const draw = canvas.getContext('2d');
    if (image === null || draw === null) return setError('This browser cannot crop a picture.');
    const r = cropRect(image.naturalWidth, image.naturalHeight, zoom);
    draw.drawImage(image, r.sx, r.sy, r.sw, r.sh, 0, 0, ART_LIMITS.width, ART_LIMITS.height);
    const blob = await canvasBlob(canvas);
    if (blob === null) return setError('The picture did not crop. Pick another one.');
    if (blob.size > ART_LIMITS.photoBytes) return setError('The cropped picture is larger than 5 MB.');
    onApply(blob);
  };
  return (
    <Dialog open onClose={onClose} title="Crop the picture">
      <div className="lw-partners-crop">
        <img ref={img} src={src} alt="The picture to crop" style={{ transform: `scale(${zoom})` }} />
      </div>
      <Input label="Zoom" type="range" min={1} max={3} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.currentTarget.value))} />
      <p className="lw-partners-muted">The frame keeps 16:9. Saved as 1280 × 720.</p>
      {error !== null ? <p role="alert">{error}</p> : null}
      <div className="lw-console-actions">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void apply()}>Apply</Button>
      </div>
    </Dialog>
  );
}

const MODES = [
  { value: 'auto', label: 'Auto' },
  { value: 'brand', label: 'Brand art' },
  { value: 'upload', label: 'Custom' },
];

const modeOf = (c: ArtChoice): string => (c.art === null ? 'auto' : c.art.kind);

/** One brand art of the product, as `GET /bots/brand-arts` gives it. */
export interface BrandArtRow {
  key: string;
  title: string;
  imageUrl: string;
}

/** The brand arts as "Brand art 1" to "Brand art n", in the order of the product. */
function BrandArtSelect({ value, onChange }: ArtFieldProps): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const read = usePoll((signal) => client.get<{ rows: BrandArtRow[] }>(scope.path('/bots/brand-arts'), undefined, signal), null, { key: scope.path('') });
  const rows = read.data?.rows;
  if (rows === undefined) return read.error !== null ? <p role="alert">{read.error.message}</p> : null;
  if (rows.length === 0) return <p className="lw-partners-muted">The product has no brand art. Pick Auto or Custom.</p>;
  const key = value.art?.kind === 'brand' ? value.art.key : '';
  const options = [{ value: '', label: 'Pick an art' }, ...rows.map((r, i) => ({ value: r.key, label: `Brand art ${i + 1}` }))];
  const pick = (next: string): void => {
    const row = rows.find((r) => r.key === next);
    onChange(row === undefined ? { art: null, preview: null, fileName: null } : { art: { kind: 'brand', key: row.key }, preview: row.imageUrl, fileName: null });
  };
  return <Select label="Brand art" options={options} value={key} onChange={(e) => pick(e.target.value)} />;
}

interface Upload {
  file: Blob;
  name: string;
  media: 'photo' | 'video';
  seconds?: number;
}

/** Uploads one file to the address that the art route gives; the stored art goes to `onDone`. */
function useUpload(onDone: (art: StoredArt, upload: Upload) => void) {
  const { client } = useConsole();
  const scope = usePartnerScope();
  return useWrite(
    async (u: Upload) => {
      const size = u.media === 'photo' ? { width: ART_LIMITS.width, height: ART_LIMITS.height } : {};
      const slot = await client.post<{ url: string; art: StoredArt }>(scope.path('/bots/art'), { media: u.media, contentType: u.file.type, bytes: u.file.size, ...size, ...(u.seconds !== undefined ? { seconds: u.seconds } : {}) });
      const put = await fetch(slot.url, { method: 'PUT', body: u.file, headers: { 'content-type': u.file.type } });
      if (!put.ok) throw new Error(`The upload failed with HTTP ${put.status}. Try again.`);
      return { art: slot.art, upload: u };
    },
    { done: false, refusals: BOT_REFUSALS, onDone: (out) => onDone(out.art, out.upload) },
  );
}

export interface ArtFieldProps {
  value: ArtChoice;
  onChange: (next: ArtChoice) => void;
}

/** The welcome art field: Auto, a brand art of the product, or an upload with its crop. */
export function ArtField({ value, onChange }: ArtFieldProps): ReactNode {
  const [mode, setMode] = useState(modeOf(value));
  const [cropping, setCropping] = useState<{ src: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = useUpload((art, u) => onChange({ art, preview: u.media === 'photo' ? URL.createObjectURL(u.file) : null, fileName: u.name }));
  const busy = upload.busy;
  useEffect(() => () => (cropping === null ? undefined : URL.revokeObjectURL(cropping.src)), [cropping]);
  const pick = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.currentTarget.files?.[0];
    if (file === undefined) return;
    const refusal = fileRefusal(file);
    setError(refusal);
    if (refusal !== null) return;
    const url = URL.createObjectURL(file);
    if (file.type.startsWith('image/')) return setCropping({ src: url, name: file.name });
    const seconds = await videoSeconds(url);
    URL.revokeObjectURL(url);
    if (seconds === null) return setError('The video does not play here. Pick another MP4.');
    if (seconds > ART_LIMITS.videoSeconds) return setError('The video is longer than 60 seconds.');
    await upload.run({ file, name: file.name, media: 'video', seconds });
  };
  const choose = (next: string): void => {
    setMode(next);
    setError(null);
    if (next === 'auto') onChange(AUTO_ART);
    if (next === 'brand') onChange({ art: null, preview: null, fileName: null });
  };
  return (
    <fieldset className="lw-partners-fieldset">
      <Select label="Welcome art" options={MODES} value={mode} onChange={(e) => choose(e.target.value)} />
      {mode === 'auto' ? <p className="lw-partners-muted">The art of the product on each start.</p> : null}
      {mode === 'brand' ? <BrandArtSelect value={value} onChange={onChange} /> : null}
      {mode === 'upload' ? (
        <>
          <Input label="Picture or video" type="file" accept={[...ART_LIMITS.photoTypes, ...ART_LIMITS.videoTypes].join(',')} disabled={busy} onChange={(e) => void pick(e)} />
          <p className="lw-partners-muted">Picture: cropped to 1280 × 720, 5 MB at most. Video: MP4, 20 MB and 60 seconds at most.</p>
          {value.fileName !== null ? <p className="lw-partners-muted">{`Uploaded: ${value.fileName}`}</p> : null}
        </>
      ) : null}
      {error !== null ? <p role="alert">{error}</p> : null}
      {cropping !== null ? (
        <CropDialog
          src={cropping.src}
          onClose={() => setCropping(null)}
          onApply={(blob) => {
            const name = cropping.name;
            setCropping(null);
            void upload.run({ file: new File([blob], name, { type: 'image/jpeg' }), name, media: 'photo' });
          }}
        />
      ) : null}
    </fieldset>
  );
}
