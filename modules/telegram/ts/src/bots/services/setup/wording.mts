// The words of BotFather: its commands, its button labels and the parts of its replies that a setup
// step waits for. When BotFather changes a text, this file is the only one to correct.

export const COMMANDS = {
  myBots: '/mybots',
  newBot: '/newbot',
  inline: '/setinline',
  joinGroups: '/setjoingroups',
  privacy: '/setprivacy',
  myApps: '/myapps',
  newApp: '/newapp',
  /** Turns inline mode off, and skips the demo GIF of a new app. */
  empty: '/empty',
} as const;

export const LABELS = {
  apiToken: 'API Token',
  editMiniAppUrl: 'Edit Mini App URL',
  enable: 'Enable',
  disable: 'Disable',
  bot: (username: string): string => `@${username}`,
  /** A button of `/myapps`. */
  app: (username: string, shortName: string): string => `${shortName} @${username}`,
  appEdit: { title: 'Edit Title', description: 'Edit Description', url: 'Edit Web App URL', photo: 'Edit Photo' },
} as const;

/** The menu items of a setting under `/mybots` and the bot, in order. */
export const MENU_PATHS = {
  mainMiniApp: ['Bot Settings', 'Configure Mini App', 'Enable Mini App'],
  inlineMode: ['Bot Settings', 'Inline Mode'],
  groups: ['Bot Settings', 'Allow Groups?'],
  groupPrivacy: ['Bot Settings', 'Group Privacy'],
  businessMode: ['Bot Settings', 'Business Mode'],
  descriptionPicture: ['Edit Bot', 'Edit Description Picture'],
  splashScreen: ['Bot Settings', 'Configure Mini App', 'Configure Splash Screen'],
  mediaPreviews: ['Edit Bot', 'Edit Media Previews'],
  privacyLink: ['Edit Bot', 'Edit Privacy Policy'],
} as const;

const splashColour = /send me your Mini App.s (background|header) colou?r/i;
const splashDone = /Success! Mini App splash screen was updated/i;

export const REPLIES = {
  any: /./s,
  success: /success|done/i,
  chooseBot: /choose a bot|which bot will be|you have currently no bots/i,
  botMenu: /what do you want to do with the bot/i,
  newBotName: /how are we going to call it|choose a name/i,
  newBotUsername: /choose a username/i,
  newBotDone: /congratulations on your new bot/i,
  token: /token/i,
  /** The prompt of a switch, whose keyboard shows Enable and Disable. */
  switchPrompt: /current status is/i,
  inlinePrompt: /placeholder/i,
  urlPrompt: /url/i,
  privacyPolicyPrompt: /privacy policy/i,
  picturePrompt: /picture|video|animation/i,
  splashIconPrompt: /icon|svg|splash/i,
  splashColour,
  splashDone,
  splashNext: new RegExp(`${splashColour.source}|${splashDone.source}`, 'i'),
  splashBackground: (colour: string): RegExp => new RegExp(`^Background Color: .*${colour}$`, 'mi'),
  appList: /choose (a|an|the) (web )?app|no (web )?apps/i,
  appMenu: /edit|app/i,
  appTitle: /title/i,
  appDescription: /description/i,
  appPhoto: /photo/i,
  appGif: /gif|demo/i,
  appUrl: /url/i,
  appShortName: /short name/i,
  appDone: /done|congratulations|you can now use \S+ as the short_name/i,
} as const;

const TOKEN = /\d{6,}:[A-Za-z0-9_-]{30,}/g;
const CREATED = /t\.me\/(\w+)/;
const FLOOD = /too many attempts.*?(\d+)\s*(second|minute|hour)/is;
const UNIT_SECONDS: Readonly<Record<string, number>> = { second: 1, minute: 60, hour: 3600 };

/** The first bot token in a text of BotFather. */
export const tokenIn = (text: string): string | undefined => text.match(TOKEN)?.[0];

/** The username that BotFather gave a new bot. */
export const createdUsername = (text: string): string | undefined => CREATED.exec(text)?.[1];

/** The wait that BotFather asks for, in seconds. Undefined when the text asks for none. */
export function floodSeconds(text: string): number | undefined {
  const found = FLOOD.exec(text);
  return found ? Number(found[1]) * (UNIT_SECONDS[(found[2] as string).toLowerCase()] as number) : undefined;
}
