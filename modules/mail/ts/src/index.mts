// The public API of @launchwrighthq/mail.
export {
  type AddressInput,
  type MailAddress,
  type MailAttachment,
  type MailMessage,
  type MailTransport,
  type NormalizedMessage,
  type SendResult,
  TRANSPORT_CAPABILITIES,
  TRANSPORT_SPEC_VERSION,
  type TransportCapability,
} from './drivers/transport/contract.mts';
export { FakeTransport, type FakeSent } from './drivers/transport/fake.mts';
export { LogTransport, logTransportConfig } from './drivers/transport/log.mts';
export { MailgunTransport, mailgunConfig, type MailgunConfig } from './drivers/transport/mailgun.mts';
export { RAPIDMAIL_API, RapidmailTransport, rapidmailTransportConfig, type RapidmailTransportConfig } from './drivers/transport/rapidmail.mts';
export { ResendTransport, resendConfig, type ResendConfig } from './drivers/transport/resend.mts';
export { SmtpTransport, smtpConfig, type SmtpConfig, type SmtpSender } from './drivers/transport/smtp.mts';
export {
  header,
  type InboundHeaders,
  type InboundVerifier,
  MailInbound,
  type MailInboundVerifier,
  type MailEventType,
  mailgunVerifier,
  type NormalizedEvent,
  rapidmailVerifier,
  resendVerifier,
} from './services/inbound.mts';
export * from './events.mts';
export { type FailedHook, type FailedMail, MailManager, type SendOptions, type SentHook, type SentMail, type TemplateMessage } from './services/manager.mts';
export { type EnqueueOptions, MailOutbox, type OutboxBuild, type OutboxRow, type OutboxRun, type OutboxScope, type OutboxSettings, retryable } from './services/outbox.mts';
export { MailSuppressions, type Suppression } from './services/suppressions.mts';
export { mailUserDataHook, RECIPIENT_ERASED } from './services/user-data-hook.mts';
export { formatAddress, normalizeMessage, parseAddress } from './services/message.mts';
export {
  BUILTIN_LAYOUTS,
  DEFAULT_LAYOUT,
  localeChain,
  MailRenderer,
  type RenderedMail,
  type RenderOptions,
  type TemplateVars,
  textDirection,
} from './services/render.mts';
export { FileTemplates, TEMPLATE_ID, type TemplateParts, type TemplateVersion, TemplateVersions } from './services/templates.mts';
export { mailCommand, type MailCommandOptions, PREVIEW_DIR } from './commands/mail.command.mts';
export { mailConfig, type MailConfig, type MailInboundConfig, type MailTemplatesConfig } from './config.mts';
export { mailProvider } from './provider.mts';
export { mailOutbox, mailSuppressions, mailTables, mailTemplates, type OutboxState, type SuppressionReason, type TemplateMessages } from './schema.mts';
export { MAIL } from './tokens.mts';
