import { FakeStateDriver } from '../../services/fake.mts';
import { fileRules, isRuleFile, type StaticDeployment, type StaticFile, type StaticSite, type StaticSiteDriver, type StaticSiteSettings } from './contract.mts';

/** The `staticSite` fake: keeps the files of the last deploy of each project in `sites`. */
export class FakeStaticSiteDriver extends FakeStateDriver<StaticSiteSettings> implements StaticSiteDriver {
  readonly sites = new Map<string, Map<string, StaticFile>>();

  constructor(_cfg: Record<string, unknown> = {}) {
    super('staticSite');
  }

  async deploy(site: StaticSite): Promise<StaticDeployment> {
    const before = this.sites.get(site.project) ?? new Map<string, StaticFile>();
    const files = new Map(site.files.map((f) => [f.path, f]));
    let uploaded = 0;
    for (const f of site.files) {
      if (isRuleFile(f.path)) continue;
      const old = before.get(f.path);
      if (old === undefined || Buffer.compare(Buffer.from(old.body), Buffer.from(f.body)) !== 0) uploaded += 1;
    }
    this.sites.set(site.project, files);
    return { project: site.project, url: `https://${site.project}.fake.test`, files: site.files.filter((f) => !isRuleFile(f.path)).length, uploaded, rules: fileRules(site) };
  }
}
