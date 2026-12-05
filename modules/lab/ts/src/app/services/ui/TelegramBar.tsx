import type { ReactNode } from 'react';
import { TELEGRAM_BAR_PX } from './fit.mts';

/** The Mini App header bar that Telegram draws above the page: Back, the title and the menu. */
export function TelegramBar({ title, theme }: { title: string; theme: string }): ReactNode {
  return (
    <div className={`lab-tg-bar lab-tg-bar--${theme}`} style={{ height: TELEGRAM_BAR_PX }} aria-hidden="true">
      <span className="lab-tg-back">Back</span>
      <span className="lab-tg-title">{title}</span>
      <span className="lab-tg-menu">...</span>
    </div>
  );
}
