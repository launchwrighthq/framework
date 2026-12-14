/** @jsxImportSource react */
// The chat of a bot as a reader meets it in Telegram's light theme: the bot head, the /start of the
// reader, the welcome card with its art, text and button, and the menu button that opens the
// Mini App. The bot request, the bot page, the request review and the broadcast composer draw it.
import { ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { BotAvatar } from './bot-parts.tsx';

export interface ChatCard {
  /** The address of the picture, or null for the art of the product's card. */
  image: string | null;
  /** The words on the art when no picture shows: the name of the bot or the brand. */
  artTitle: string;
  /** The text under the art; null for the product's own welcome. */
  text: string | null;
  /** The label of the button under the text. */
  button: string | null;
  /** A video: the art shows a play mark. */
  video?: boolean;
}

export interface ChatPreviewProps {
  /** The name in the head of the chat. */
  name: string;
  card: ChatCard;
  /** The reader's first message. Null: the card shows alone, as a broadcast does. */
  start?: string | null;
  label?: string;
}

const DEFAULT_TEXT = 'The welcome of the product, in the language of each reader.';

function Card({ card }: { card: ChatCard }): ReactNode {
  return (
    <div className="lw-partners-chat-card">
      {card.image !== null ? (
        <img className="lw-partners-chat-art" src={card.image} alt="" />
      ) : (
        <div className="lw-partners-chat-art lw-partners-chat-art-auto" aria-label="Art of the product">
          <strong>{card.artTitle}</strong>
          {card.video === true ? <span aria-label="Video">▶</span> : null}
        </div>
      )}
      <p className={card.text === null ? 'lw-partners-muted' : undefined}>{card.text ?? DEFAULT_TEXT}</p>
      {card.button !== null ? <span className="lw-partners-chat-button">{card.button}</span> : null}
    </div>
  );
}

/** The chat of a bot in a phone or a desktop frame. */
export function ChatPreview({ name, card, start = '/start', label = 'Bot preview' }: ChatPreviewProps): ReactNode {
  const [size, setSize] = useState('phone');
  return (
    <section className="lw-partners-chat-wrap" aria-label={label}>
      <ToggleGroup
        label="Preview size"
        value={size}
        onChange={setSize}
        items={[
          { value: 'phone', label: 'Phone' },
          { value: 'desktop', label: 'Desktop' },
        ]}
      />
      <div className={`lw-partners-chat lw-partners-chat-${size}`}>
        <div className="lw-partners-chat-head">
          <BotAvatar name={name} />
          <span className="lw-partners-stack">
            <strong>{name}</strong>
            <small>bot</small>
          </span>
        </div>
        <div className="lw-partners-chat-wall">
          {start !== null ? <span className="lw-partners-chat-out">{start}</span> : null}
          <Card card={card} />
        </div>
        <div className="lw-partners-chat-input">
          <span className="lw-partners-chat-menu">Open</span>
          <span>Message</span>
        </div>
      </div>
    </section>
  );
}
