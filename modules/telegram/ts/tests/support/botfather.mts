// A scripted BotFather behind a fake Telegram link: it lists bots, makes one, and keeps the settings
// that a setup writes. Its answers carry the phrases that the setup waits for.
import type { Clock } from '@launchwrighthq/kernel';
import type { TgBotInfo } from '../../src/engine/services/types.mts';
import { FakeBotApi, type FakeLinks, fakeLinks, type FakeLinkScript, fakeSignIn, telegramRefusal } from '../../src/testing/index.mts';

export const OWNER_ID = 7_000_001n;
const BOTFATHER_ID = 93_372_553n;
const HASH = 5n;

/** A clock whose sleep returns at once and moves the time. */
export function skipClock(start = '2026-01-01T00:00:00Z'): Clock & { sleeps: number[] } {
  let now = Date.parse(start);
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => now,
    date: () => new Date(now),
    async sleep(ms) {
      sleeps.push(ms);
      now += ms;
    },
  };
}

interface FakeBot {
  id: number;
  token: string;
  settings: Record<string, string>;
  apps: string[];
}

interface Answer {
  text: string;
  /** Inline buttons under the message. */
  inline?: string[];
  /** Keyboard buttons. An empty list hides the keyboard. */
  keyboard?: string[];
  /** Handles the next text or file. */
  next?: (input: string) => Answer;
}

type Params = Record<string, unknown>;
type Row = Record<string, unknown> & { id: number };

const encode = (label: string): Uint8Array => new TextEncoder().encode(label);
const rows = (labels: readonly string[], button: (text: string) => object): object[] => labels.map((text) => ({ buttons: [button(text)] }));

function markup({ inline, keyboard }: Answer): object {
  if (inline) return { replyMarkup: { className: 'ReplyInlineMarkup', rows: rows(inline, (text) => ({ className: 'KeyboardInlineButton', text, type: { className: 'InlineButtonTypeCallback', data: encode(text) } })) } };
  if (keyboard?.length === 0) return { replyMarkup: { className: 'ReplyKeyboardHide' } };
  return keyboard ? { replyMarkup: { className: 'ReplyKeyboardMarkup', rows: rows(keyboard, (text) => ({ className: 'KeyboardButton', text })) } } : {};
}

export class ScriptedBotFather {
  readonly bots = new Map<string, FakeBot>();
  /** The texts, `[button]` presses and `<file>` uploads of the owner, in order. */
  readonly heard: string[] = [];
  /** A text by the message that it answers in place of the script. Each one is given once. */
  readonly instead = new Map<string, string | Error>();
  readonly links: FakeLinks;
  readonly api = new FakeBotApi();
  /** The number of previews that each bot has. */
  readonly previews: Array<{ media: object }> = [];
  private readonly history: Row[] = [];
  private nextId = 1;
  private edits = 1;
  private current = '';
  private wait: Answer['next'];

  constructor(script: FakeLinkScript = {}) {
    this.links = fakeLinks({ ...fakeSignIn(), ...this.script(), ...script });
    this.api.on('getMe', (_params, { botId }) => this.me(botId));
  }

  add(username: string, id = 111_111): FakeBot {
    const bot: FakeBot = { id, token: `${id}:${'A'.repeat(35)}`, settings: { groups: 'on', privacy: 'on', inline: 'off' }, apps: [] };
    this.bots.set(username, bot);
    return bot;
  }

  private me(id: number): TgBotInfo | Error {
    const found = [...this.bots].find(([, b]) => b.id === id);
    if (!found) return new Error('no such bot');
    const [username, { settings: s }] = found;
    return { id, is_bot: true, first_name: 'Bot', username, can_join_groups: s['groups'] === 'on', can_read_all_group_messages: s['privacy'] === 'off', supports_inline_queries: s['inline'] !== 'off', has_main_web_app: s['mainApp'] !== undefined } as TgBotInfo;
  }

  private script(): FakeLinkScript {
    return {
      'contacts.ResolveUsername': ({ username }: Params) => ({ users: [{ className: 'User', id: username === 'BotFather' ? BOTFATHER_ID : BigInt(this.bots.get(String(username))?.id ?? 0), accessHash: HASH, username }] }),
      'messages.GetHistory': () => ({ className: 'messages.Messages', messages: this.history.map((m) => ({ ...m })) }),
      'messages.SendMessage': ({ message }: Params) => this.hear(String(message), String(message)),
      'messages.SendMedia': ({ media }: Params) => {
        const { file } = media as { file: { name: string } };
        return this.hear(`<${file.name}>`, file.name);
      },
      'messages.GetBotCallbackAnswer': ({ data }: Params) => this.press(new TextDecoder().decode(data as Uint8Array)),
      'upload.SaveFilePart': true,
      'bots.GetPreviewMedias': () => [...this.previews],
      'bots.AddPreviewMedia': ({ media }: Params) => {
        const added = { media: { photo: { id: BigInt(this.previews.length + 1), accessHash: HASH, fileReference: new Uint8Array() } } };
        this.heard.push(`<preview ${(media as { file: { name: string } }).file.name}>`);
        this.previews.push(added);
        return added;
      },
      'bots.DeletePreviewMedia': ({ media }: Params) => {
        this.previews.splice(0, (media as unknown[]).length);
        return true;
      },
    };
  }

  private hear(shown: string, input: string): unknown {
    this.history.unshift({ className: 'Message', id: this.nextId++, message: input, out: true });
    this.heard.push(shown);
    const other = this.takeInstead(shown);
    if (other instanceof Error) return other;
    this.say(other === undefined ? this.answer(input) : { text: other });
    return {};
  }

  private press(label: string): unknown {
    this.heard.push(`[${label}]`);
    const other = this.takeInstead(`[${label}]`);
    if (other instanceof Error) return other;
    const answer = other === undefined ? this.menu(label) : { text: other };
    this.wait = answer.next;
    const shown = this.history.find((m) => !m['out']) as Row;
    delete shown['replyMarkup'];
    Object.assign(shown, { message: answer.text, editDate: this.edits++, ...markup(answer) });
    return {};
  }

  private takeInstead(key: string): string | Error | undefined {
    const text = this.instead.get(key);
    this.instead.delete(key);
    return text;
  }

  private say(answer: Answer): void {
    this.wait = answer.next;
    this.history.unshift({ className: 'Message', id: this.nextId++, message: answer.text, ...markup(answer) });
  }

  private get bot(): FakeBot {
    return this.bots.get(this.current) as FakeBot;
  }

  private set(key: string, done = 'Success! The setting was updated.'): (value: string) => Answer {
    return (value) => {
      this.bot.settings[key] = value;
      return { text: done, keyboard: [] };
    };
  }

  /** Asks for the bot on the keyboard, then goes on. */
  private choose(text: string, next: () => Answer): Answer {
    return {
      text,
      keyboard: [...this.bots.keys()].map((b) => `@${b}`),
      next: (name) => {
        this.current = name.slice(1);
        return next();
      },
    };
  }

  private toggle(key: string): Answer {
    return this.choose('Choose a bot to change this setting.', () => ({
      text: `Current status is: ${this.bot.settings[key]}`,
      keyboard: ['Enable', 'Disable'],
      next: (press) => this.set(key)(press === 'Enable' ? 'on' : 'off'),
    }));
  }

  private answer(input: string): Answer {
    const commands: Record<string, () => Answer> = {
      '/mybots': () => (this.bots.size === 0 ? { text: 'You have currently no bots' } : { text: 'Choose a bot from the list below:', inline: [...this.bots.keys()].map((b) => `@${b}`) }),
      '/newbot': () => ({ text: 'Alright, a new bot. How are we going to call it? Please choose a name for your bot.', next: () => ({ text: "Good. Now let's choose a username for your bot.", next: (name) => this.make(name) }) }),
      '/setinline': () => this.choose('Choose a bot to change inline queries status.', () => ({ text: 'Send me the placeholder message, or /empty.', keyboard: [], next: (t) => this.set('inline')(t === '/empty' ? 'off' : t) })),
      '/setjoingroups': () => this.toggle('groups'),
      '/setprivacy': () => this.toggle('privacy'),
      '/newapp': () => this.choose('Choose a bot that will be offering the web app.', () => this.newApp()),
      '/myapps': () => {
        const names = [...this.bots].flatMap(([name, b]) => b.apps.map((a) => `${a} @${name}`));
        return names.length === 0 ? { text: 'You have no web apps yet.' } : { text: 'Choose a web app from the list below:', inline: names };
      },
    };
    const command = commands[input];
    if (command && input !== '/empty') return command();
    return this.wait ? this.wait(input) : { text: 'Unrecognized command. Say what?' };
  }

  private make(username: string): Answer {
    const { token } = this.add(username, 222_222);
    return { text: `Done! Congratulations on your new bot. You will find it at t.me/${username}. Use this token to access the HTTP API:\n${token}` };
  }

  private newApp(): Answer {
    const ask = (texts: string[], fields: Record<string, string> = {}): Answer => {
      const [text, ...rest] = texts as [string, ...string[]];
      return { text, keyboard: [], next: (input) => (rest.length > 0 ? ask(rest, { ...fields, [text]: input }) : this.appMade(input)) };
    };
    return ask(['Please enter a title for the web app.', 'Please enter a short description.', 'Please upload a photo.', 'Now upload a demo GIF or send /empty.', 'Now send me the Web App URL.', 'Now please choose a short name for your web app.']);
  }

  private appMade(shortName: string): Answer {
    this.bot.apps.push(shortName);
    return { text: `Congratulations! You can now use ${shortName} as the short_name.` };
  }

  /** The screen that a button opens. Each one stands on the bot that was pressed before. */
  private menu(label: string): Answer {
    if (label.startsWith('@')) {
      this.current = label.slice(1);
      return { text: 'Here it is. What do you want to do with the bot?', inline: ['API Token', 'Edit Bot', 'Bot Settings'] };
    }
    if (label.includes(' @')) return { text: 'Edit your app info.', inline: ['Edit Title', 'Edit Description', 'Edit Web App URL', 'Edit Photo'] };
    const { settings } = this.bot;
    const screens: Record<string, () => Answer> = {
      'API Token': () => ({ text: `Here is the token for bot @${this.current}:\n${this.bot.token}` }),
      'Bot Settings': () => ({ text: 'Settings for the bot.', inline: ['Inline Mode', 'Configure Mini App'] }),
      'Edit Bot': () => ({ text: 'Edit the bot info.', inline: ['Edit Description Picture', 'Edit Privacy Policy'] }),
      'Configure Mini App': () => ({ text: `Mini App settings.\nBackground Color: light ${settings['splash'] ?? 'default'}`, inline: settings['mainApp'] === undefined ? ['Enable Mini App'] : ['Edit Mini App URL', '🎨 Configure Splash Screen'] }),
      'Enable Mini App': () => ({ text: 'Send me the URL of the Mini App.', next: this.set('mainApp') }),
      'Edit Mini App URL': () => ({ text: 'Send me the URL of the Mini App.', next: this.set('mainApp') }),
      'Edit Privacy Policy': () => ({ text: 'Send me the new privacy policy URL.', next: this.set('privacyUrl') }),
      'Edit Description Picture': () => ({ text: 'Send me a picture or a video.', next: this.set('picture') }),
      '🎨 Configure Splash Screen': () => ({ text: 'Send me an SVG icon.', next: () => this.splashColour('background') }),
    };
    const edit = (): Answer => ({ text: 'Send me the new value.', next: this.set(label) });
    return (screens[label] ?? edit)();
  }

  private splashColour(part: 'background' | 'header'): Answer {
    return {
      text: `Now send me your Mini App's ${part} color.`,
      next: (value) => {
        if (part === 'background') return this.splashColour('header');
        return this.set('splash', 'Success! Mini App splash screen was updated.')(value.split(' ')[1] as string);
      },
    };
  }
}

export const flood = (seconds: number): Error => telegramRefusal('FLOOD_WAIT', seconds);
