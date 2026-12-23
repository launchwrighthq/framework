/** @jsxImportSource react */
// The addresses of a link as a partner copies them: each enabled parameter shows as `{name}`, which
// an ad network fills in. The list, the link page and the link dialog draw them here.
import { CopyButton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { LinkView } from '../../http/links.mts';
import { clickIdRoom, copiedAddress, type FaceKind, payloadLength, STARTAPP_MAX } from '../../services/links-addresses.mts';

/** The part of a link that its addresses need. */
export type AddressedLink = Pick<LinkView, 'kind' | 'faces' | 'params'>;

const FACE_LABELS: Record<FaceKind, string> = {
  web: 'Web',
  landing: 'Landing page',
  miniapp: 'Mini App',
  miniappProxied: 'Mini App, on the link domain',
  bot: 'Bot chat',
  botProxied: 'Bot chat, on the link domain',
  botBare: 'Bot, no parameters',
};

const NO_ADDRESS: Record<LinkView['kind'], string> = {
  direct: 'No address yet: set the app address of the project.',
  landing: 'No address yet: pick a landing for the link.',
  bot: 'No address yet: the bot is not live.',
};

/** The first address of a link with its copy button, or null for a link without one. */
export function FirstAddress({ link, children }: { link: AddressedLink; children?: ReactNode }): ReactNode {
  const [first] = link.faces;
  if (first === undefined) return null;
  const address = copiedAddress(first, link.params);
  return (
    <span className="lw-partners-address">
      <code className="lw-partners-mono" title={address}>
        {address}
      </code>
      <CopyButton text={address} label="Copy" />
      {children}
    </span>
  );
}

/** The warning of a Mini App address that Telegram cuts or refuses, or null. */
function tooLong(face: LinkView['faces'][number], address: string): string | null {
  const length = face.kind === 'miniapp' ? payloadLength(address) : null;
  return length === null || length <= STARTAPP_MAX ? null : `The Mini App address is too long: ${length} characters after startapp, and Telegram takes ${STARTAPP_MAX}. Remove a parameter.`;
}

/** The room of the bot chat address for a click id, with the address to use for a longer one, or null for a link without that address. */
function clickIdHint(rows: ReadonlyArray<{ face: LinkView['faces'][number]; address: string }>): string | null {
  const room = clickIdRoom(rows.find(({ face }) => face.kind === 'bot')?.address ?? '');
  if (room === null) return null;
  const other = rows.some(({ face }) => face.kind === 'botProxied') ? ' Use the bot chat address on the link domain: it keeps the link.' : '';
  return `The bot chat address takes a click id of ${room} characters at most. With a longer one Telegram drops the whole address.${other}`;
}

/** Every address of a link, each with copy. An address with parameters can be copied without them too. */
export function Addresses({ link }: { link: AddressedLink }): ReactNode {
  if (link.faces.length === 0) return <p>{NO_ADDRESS[link.kind]}</p>;
  const rows = link.faces.map((face) => ({ face, address: copiedAddress(face, link.params) }));
  const hint = clickIdHint(rows);
  const warnings = rows.flatMap(({ face, address }) => tooLong(face, address) ?? []);
  return (
    <>
      <ul className="lw-partners-faces" aria-label="Addresses">
        {rows.map(({ face, address }) => (
          <li key={face.kind}>
            <span>{FACE_LABELS[face.kind]}</span>
            <code className="lw-partners-mono">{address}</code>
            <span className="lw-partners-address">
              <CopyButton text={address} label="Copy" />
              {address === face.url ? null : <CopyButton text={face.url} label="Copy without parameters" />}
            </span>
          </li>
        ))}
      </ul>
      {rows.some(({ face, address }) => address !== face.url) ? <small className="lw-partners-muted">An ad network fills in each name in braces. For a post or a message, copy without parameters.</small> : null}
      {hint === null ? null : <small className="lw-partners-muted">{hint}</small>}
      {warnings.map((text) => (
        <p key={text} className="lw-console-form-error" role="alert">
          {text}
        </p>
      ))}
    </>
  );
}
