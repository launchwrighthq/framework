// The CSS of the phone preview of a message.
export const PHONE_CSS = `
.lw-console-phone { margin: 0 auto; width: min(320px, 100%); aspect-ratio: 9 / 18; padding: 10px; border-radius: 44px; background: #000000; box-shadow: var(--lw-console-card-shadow); }
.lw-console-phone-screen { display: flex; flex-direction: column; justify-content: flex-end; height: 100%; padding: 16px 12px; overflow: hidden; border-radius: 36px; background: #000000; }
.lw-console-phone-empty { margin: auto; color: #a3a3a3; font-size: 14px; text-align: center; }
.lw-console-phone-message { display: grid; gap: 6px; justify-items: start; }
.lw-console-phone-sender { font-size: 12px; font-weight: 600; color: #d4d4d4; }
.lw-console-phone-bubble { display: grid; gap: 4px; max-width: 100%; overflow: hidden; border-radius: 14px 14px 14px 4px; background: #1f1f1f; color: #ffffff; font-size: 14px; line-height: 1.4; }
.lw-console-phone-image { display: block; width: 100%; max-height: 180px; object-fit: cover; }
.lw-console-phone-title { padding: 8px 12px 0; }
.lw-console-phone-body { margin: 0; padding: 0 12px 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.lw-console-phone-title:last-child { padding-bottom: 8px; }
.lw-console-phone-buttons { display: grid; gap: 4px; width: 100%; }
.lw-console-phone-button { padding: 8px; border-radius: 10px; background: #2a2a2a; color: #ffffff; font-size: 13px; text-align: center; }
`;
