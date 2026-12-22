// The story step of `lw lab check`. Each kit with a project story in `lab/kit/<kit>/` loads its
// framework and project stories through the app of the kit, and `checkStories` finds a repeated id,
// an empty group and a default or preset outside its control. A kit with no project story loads
// nothing: the framework gate checks the framework stories.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { checkStories, type Story } from '@launchwrighthq/ui/stories';
import { projectStoryFiles } from '../ui/services/kit-mount.mts';
import type { CheckFailure } from './check-types.mts';
import type { UiKitName } from './kit-protocol.mts';
import { loadStoryCatalogue, type StoryCatalogueEntry } from './story-catalogue.mts';

const KITS: readonly UiKitName[] = ['solid', 'react'];

const FIX = {
  id: 'Give the story a slug id that no framework or project story of the kit uses.',
  group: 'Give the story a group, such as one of STORY_GROUPS of @launchwrighthq/ui/stories.',
  value: 'Change the default or the preset value so that it fits the options of its control.',
} as const;

function fixOf(message: string): string {
  if (message.startsWith('the id ')) return FIX.id;
  if (message === 'the group is empty') return FIX.group;
  return FIX.value;
}

/** A catalogue entry as the `Story` that `checkStories` reads: the check needs no component. */
function asStory(entry: StoryCatalogueEntry): Story {
  return { ...entry, from: entry.from, component: undefined, render: undefined };
}

async function kitFailures(root: string, kit: UiKitName, apps: readonly string[]): Promise<CheckFailure[]> {
  const slug = `kit/${kit}`;
  let entries: StoryCatalogueEntry[];
  try {
    entries = await loadStoryCatalogue({ root, kit, apps });
  } catch (error) {
    if (!(error instanceof LaunchwrightError) || error.code !== 'lab.kit.app') throw error;
    return [{ slug, message: error.message, fix: `Add the Vite config of a ${kit} app to lab.apps, or move the stories out of lab/kit/${kit}/.` }];
  }
  return checkStories(entries.map(asStory)).map((f) => ({ slug, message: `story ${f.id}: ${f.message}`, fix: fixOf(f.message) }));
}

/** The story faults of each kit that has project stories. `apps` are the Vite configs of `lab.client` and `lab.apps`. */
export async function storyFailures(root: string, apps: readonly string[]): Promise<CheckFailure[]> {
  const kits: UiKitName[] = [];
  for (const kit of KITS) if ((await projectStoryFiles(root, kit)).length > 0) kits.push(kit);
  const failures: CheckFailure[] = [];
  for (const kit of kits) failures.push(...(await kitFailures(root, kit, apps)));
  return failures;
}
