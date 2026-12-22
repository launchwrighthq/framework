// The live preview of a message in a phone frame: the sender, the picture, the title, the body and
// the buttons, as a chat bubble. A form beside it updates it on each key press.
import type { ReactNode } from 'react';
import { useConsole } from './context.tsx';
import './css/phone.css';

export interface PhonePreviewProps {
  title?: string;
  body?: string;
  /** The URL of the picture over the text. */
  image?: string | null;
  /** The labels of the buttons under the message. */
  buttons?: readonly string[];
  /** The name over the message, for example the name of the bot. */
  sender?: string;
  /** The text with no title and no body. Default "Type a title and a body." */
  emptyText?: string;
  /** The name of the preview for assistive technology. Default "Preview". */
  label?: string;
}

/** A phone with one message in it. */
export function PhonePreview({ title, body, image, buttons, sender, emptyText, label }: PhonePreviewProps): ReactNode {
  const { t } = useConsole();
  const empty = (title ?? '').trim() === '' && (body ?? '').trim() === '';
  return (
    <figure className="lw-console-phone" aria-label={label ?? t('console.preview.label')}>
      <div className="lw-console-phone-screen">
        {empty ? (
          <p className="lw-console-phone-empty">{emptyText ?? t('console.preview.empty')}</p>
        ) : (
          <div className="lw-console-phone-message">
            {sender === undefined ? null : <span className="lw-console-phone-sender">{sender}</span>}
            <div className="lw-console-phone-bubble">
              {image ? <img className="lw-console-phone-image" src={image} alt="" /> : null}
              {title ? <strong className="lw-console-phone-title">{title}</strong> : null}
              {body ? <p className="lw-console-phone-body">{body}</p> : null}
            </div>
            {buttons !== undefined && buttons.length > 0 ? (
              <div className="lw-console-phone-buttons">
                {buttons.map((text, i) => (
                  <span key={`${i}:${text}`} className="lw-console-phone-button">
                    {text}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </figure>
  );
}
