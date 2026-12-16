// `@launchwrighthq/telegram/miniapp`: the `initData` check and the `startapp` codec. No import of
// the rest of the module, so the `auth` module can use it on its own.
export { MINIAPP_BOTS, type MiniAppBotResolver } from './services/bots.mts';
export {
  DEFAULT_INIT_DATA_FUTURE_SKEW_SEC,
  DEFAULT_INIT_DATA_MAX_AGE_SEC,
  type InitDataChat,
  type InitDataOptions,
  type InitDataReason,
  type InitDataUser,
  signInitData,
  TELEGRAM_INIT_DATA_KEYS,
  type VerifiedInitData,
  verifyInitData,
  verifyInitDataSignature,
} from './services/init-data.mts';
export { decodeStartApp, encodeStartApp, miniAppLink, STARTAPP_MAX_LENGTH, type StartAppFields } from './services/startapp.mts';
