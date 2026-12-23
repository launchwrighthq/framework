// The auth service: sign-in through a method, find or
// create the user, the device and the visitor of the sign-in, the second factor, sessions,
// impersonation, passwords with reset, and invites. The routes in `http/` call it; a project can
// call it too.
import type { AuditLog } from '@launchwrighthq/audit';
import type { CacheManager } from '@launchwrighthq/cache';
import type { Db } from '@launchwrighthq/db';
import type { RatePolicies } from '@launchwrighthq/http';
import type { Actor, Clock } from '@launchwrighthq/kernel';
import type { RbacService } from '@launchwrighthq/rbac';
import type { AuthConfig } from '../config.mts';
import type { MethodContext, MethodFacts, StartResult } from '../drivers/method/contract.mts';
import type { Place } from '../schema/index.mts';
import type { AuthActivity } from './activity.mts';
import { AuthAccount } from './auth-account.mts';
import { AuthPasswords } from './auth-passwords.mts';
import { AuthSignIn } from './auth-sign-in.mts';
import type { DbChallengeStore } from './challenges.mts';
import type { DeviceRow, DeviceService, Surface } from './devices.mts';
import type { LinkTokenService } from './link-tokens.mts';
import type { AuthMethodManager } from './methods.mts';
import type { PeerMailSender } from './peers.mts';
import type { SecondFactorManager } from './second-factor.mts';
import type { SessionActor, SessionInfo, SessionService, Transport } from './sessions.mts';
import type { TotpService } from './totp.mts';
import type { UserCreatedHookRegistry } from './user-created-hooks.mts';
import type { Resolution, User, UserRepository } from './users.mts';
import type { VisitorService } from './visitors.mts';

export { IMPERSONATE_PERMISSION } from './auth-account.mts';

/** The facts of the request that signs in. The routes build it from the request context. */
export interface SignInRequest {
  tenantId: string;
  ip?: string;
  locale: string;
  /** The origin of absolute URLs. */
  origin: string;
  /** The URL that consumes a magic link, with `{token}`. */
  linkUrl: string;
  /** True: a message holds a code and no link, because this browser must end the step. */
  codeOnly?: boolean;
  /** The `oidc.callback` URL of the method. */
  callbackUrl: string;
  place: Place;
  /** The trusted-browser cookie of the request. */
  trustedCookie?: string;
  /** The device key of the client (`x-lw-device`). With it, the session gets a device row. */
  deviceKey?: string;
  surface?: Surface;
  /** `bearer` gives the token in the answer body and sets no cookie. Default `cookie`. */
  transport?: Transport;
  /** False: a short session (`auth.sessions.shortMs`). */
  remember?: boolean;
  /** The IANA zone of the client (`x-lw-timezone`). */
  timezone?: string;
  /** The visitor cookie of the request. A sign-in attaches the visitor to the user. */
  visitorCookie?: string;
  /** The `auth.handoff.telegram` URL of this request, when the config gives a function. */
  telegramHandoff?: () => Promise<string | undefined>;
  /** The session audience of the route. The session of the sign-in belongs to it. Default `default`. */
  audience?: string;
}

/** A sign-in that is done. */
export interface SignedIn {
  kind: 'session';
  token: string;
  session: SessionInfo;
  user: User;
  how: Resolution;
  /** The device of the session, when the client sent a device key. */
  device?: DeviceRow;
  /** What the method learned beside the identity, such as the start parameter of a Mini App launch. No table stores it. */
  facts?: MethodFacts;
}

/** A sign-in that needs the second factor. `challenge` goes into a short cookie. */
export interface SecondFactorNeeded {
  kind: 'second-factor';
  challenge: string;
  user: User;
  how: Resolution;
}

export type SignInOutcome = SignedIn | SecondFactorNeeded;

/** The proof of the second factor: a TOTP code or a recovery code. */
export interface SecondFactorProof {
  code?: string;
  recoveryCode?: string;
  /** True: trust this browser for `auth.totp.trustMs`. */
  trust?: boolean;
}

export interface AuthDeps {
  db: Db;
  config: AuthConfig;
  methods: AuthMethodManager;
  users: UserRepository;
  sessions: SessionService;
  totp: TotpService;
  factors: SecondFactorManager;
  devices: DeviceService;
  visitors: VisitorService;
  linkTokens: LinkTokenService;
  activity: AuthActivity;
  challenges: DbChallengeStore;
  rbac: RbacService;
  audit: AuditLog;
  /** `MAIL` of the `mail` module. Only a mail feature calls it, and boot refuses one without `mail`. */
  mail: () => PeerMailSender;
  cache: () => CacheManager;
  /** The named policies of the `ratelimit` module (`RATE_POLICIES` of `http`), when it is installed. */
  policies?: () => RatePolicies | undefined;
  /** The time source. Default: `systemClock`. The provider binds `CLOCK`. */
  clock?: Clock;
  /** The hooks that run in the transaction of a new user. The provider binds `USER_CREATED_HOOKS`. */
  userCreated?: UserCreatedHookRegistry;
}

/** The parts of a sign-in request that `openSession` reads. */
export type OpenRequest = Pick<SignInRequest, 'tenantId' | 'place' | 'deviceKey' | 'surface' | 'transport' | 'remember' | 'timezone' | 'visitorCookie' | 'audience'> & { locale?: string };

/** The auth service: a facade over the sign-in, account and password parts. */
export class AuthService {
  private readonly signins: AuthSignIn;
  private readonly account: AuthAccount;
  private readonly passwords: AuthPasswords;

  constructor(protected readonly deps: AuthDeps) {
    this.signins = new AuthSignIn(deps);
    this.account = new AuthAccount(deps);
    this.passwords = new AuthPasswords(deps);
  }

  get config(): AuthConfig {
    return this.deps.config;
  }

  get sessions(): SessionService {
    return this.deps.sessions;
  }

  get totp(): TotpService {
    return this.deps.totp;
  }

  get users(): UserRepository {
    return this.deps.users;
  }

  get methods(): AuthMethodManager {
    return this.deps.methods;
  }

  get factors(): SecondFactorManager {
    return this.deps.factors;
  }

  /** The context that a method gets for one call. */
  context(req: SignInRequest): MethodContext {
    return this.signins.context(req);
  }

  /** The first step of a method: send a link or a code, or give a redirect URL. */
  start(method: string, input: unknown, req: SignInRequest): Promise<StartResult> {
    return this.signins.start(method, input, req);
  }

  /** Checks the proof through the method, then finds or creates the user, then the second factor or a session. */
  signIn(method: string, input: unknown, req: SignInRequest): Promise<SignInOutcome> {
    return this.signins.signIn(method, input, req);
  }

  /** Opens a session for a user: the device, the session, the events and the audit row. */
  openSession(user: User, method: string, req: OpenRequest, how: Resolution = 'found'): Promise<{ token: string; session: SessionInfo; device?: DeviceRow }> {
    return this.signins.openSession(user, method, req, how);
  }

  /** Ends a sign-in that needs the second factor. */
  completeSecondFactor(challenge: string | undefined, proof: SecondFactorProof, req: SignInRequest): Promise<SignedIn & { trusted?: { value: string; expiresAt: Date } }> {
    return this.signins.completeSecondFactor(challenge, proof, req);
  }

  /** True when the user needs the second factor (a role of `auth.totp.requiredFor`, or an audience with `totpRequired`) and has none on. */
  secondFactorMissing(actor: SessionActor, roles?: () => Promise<ReadonlyArray<{ slug: string }>>): Promise<boolean> {
    return this.account.secondFactorMissing(actor, roles);
  }

  /** Counts one step-up attempt of the actor under `rate`. Past it: `locked` and 429 `auth.rate.limited`. */
  limitStepUp(actor: SessionActor, place: Place, rate: string): Promise<void> {
    return this.account.limitStepUp(actor, place, rate);
  }

  /** Confirms a TOTP enrollment and writes `totp.on`. Gives the recovery codes once. */
  confirmTotp(actor: SessionActor, code: string): Promise<string[]> {
    return this.account.confirmTotp(actor, code);
  }

  /** Turns TOTP off and writes `totp.off`. The route asks for the step-up first. */
  disableTotp(actor: SessionActor): Promise<void> {
    return this.account.disableTotp(actor);
  }

  /** Starts an impersonation of `userId` by `actor`, in the audience of the actor's session. It never gives more rights than the actor holds. */
  impersonate(actor: Actor & { kind?: string; audience?: string | undefined }, userId: string, place: Place): Promise<{ token: string; session: SessionInfo }> {
    return this.account.impersonate(actor, userId, place);
  }

  /** Replaces the recovery codes of the actor with 10 new ones, after a good TOTP code. */
  regenerateRecoveryCodes(actor: SessionActor, code: string): Promise<string[]> {
    return this.account.regenerateRecoveryCodes(actor, code);
  }

  /** Ends the impersonation session of `actor`. */
  stopImpersonation(actor: SessionActor): Promise<SessionInfo> {
    return this.account.stopImpersonation(actor);
  }

  /** Sets the password of a user. Only the user or a `system` actor can set it. */
  setPassword(actor: Actor, userId: string, password: string): Promise<void> {
    return this.passwords.setPassword(actor, userId, password);
  }

  /** Sends a password reset link to `email`. The answer never tells whether the account exists. */
  requestPasswordReset(email: string, req: SignInRequest): Promise<void> {
    return this.passwords.requestPasswordReset(email, req);
  }

  /** Sets a new password from a reset link and ends every session of the user. */
  confirmPasswordReset(tenantId: string, token: string, password: string): Promise<{ userId: string }> {
    return this.passwords.confirmPasswordReset(tenantId, token, password);
  }

  /** Invites `email` to the tenant with an optional role that the inviter holds. */
  invite(actor: Actor, input: { email: string; roleId?: string }, origin: string, locale: string): Promise<{ id: string; expiresAt: Date }> {
    return this.passwords.invite(actor, input, origin, locale);
  }

  /** Accepts an invite for the signed-in user. */
  acceptInvite(actor: SessionActor, token: string): Promise<{ roleId: string | null }> {
    return this.passwords.acceptInvite(actor, token);
  }
}
