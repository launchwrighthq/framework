import { z } from '@launchwrighthq/kernel';
import { FakeStateDriver } from '../../services/fake.mts';
import { checkSignedUrl, signUrl } from '../../services/signed-url.mts';
import { refuseDirectoryScope, type SignedUrlDriver, type SignedUrlSettings, type SignOptions } from './contract.mts';

export const config = z.strictObject({ signingKey: z.string().min(1).default('fake-signing-key') });

/** The `signedUrl` fake: the framework token, with a fixed key unless the config gives one. */
export class FakeSignedUrlDriver extends FakeStateDriver<SignedUrlSettings> implements SignedUrlDriver {
  private readonly key: string;

  constructor(cfg: Record<string, unknown> = {}) {
    super('signedUrl');
    this.key = config.parse(cfg).signingKey;
  }

  async sign(url: string, opts: SignOptions): Promise<string> {
    refuseDirectoryScope(this.provider, opts);
    return signUrl(url, this.key, opts.expiresAt);
  }

  async verify(url: string, now?: number): Promise<boolean> {
    return (await checkSignedUrl(url, this.key, now)).ok;
  }
}
