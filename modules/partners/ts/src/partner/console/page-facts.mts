// The facts of each page of the partner console: its path, permission, title and sidebar entry. This file holds no
// component, so the sidebar and the route table read it before a page loads.
import { consolePage } from '@launchwrighthq/console/react';
import { partnerNav } from './top-entries.mts';

export const partnerApiFacts = consolePage({
  path: '/integrations/api',
  permission: 'integrations.read',
  kinds: ['partner'],
  title: 'Integrations',
  nav: partnerNav('integrations', { label: 'API and apps', index: 2 }),
});

export const partnerBotFacts = consolePage({
  path: '/links/bots/:id',
  permission: 'links.read',
  kinds: ['partner'],
  title: 'Bot',
  feature: 'bots',
});

export const partnerBotsFacts = consolePage({
  path: '/links/bots',
  permission: 'links.read',
  kinds: ['partner'],
  title: 'Links',
  feature: 'bots',
  nav: partnerNav('links', { label: 'Bots', index: 2 }),
});

export const partnerBroadcastsFacts = consolePage({
  path: '/broadcasts',
  permission: 'broadcasts.read',
  kinds: ['partner'],
  title: 'Broadcasts',
  feature: 'broadcasts',
  nav: partnerNav('broadcasts'),
});

export const partnerCampaignFacts = consolePage({
  path: '/campaigns/:id',
  permission: 'campaigns.read',
  feature: 'campaigns',
  kinds: ['partner'],
  title: 'Campaign',
});

export const partnerCampaignsFacts = consolePage({
  path: '/campaigns',
  permission: 'campaigns.read',
  feature: 'campaigns',
  kinds: ['partner'],
  title: 'Campaigns',
  nav: partnerNav('campaigns'),
});

export const partnerConsentFacts = consolePage({
  path: '/oauth/authorize',
  permission: null,
  kinds: ['partner'],
  title: 'Authorize',
});

export const partnerDeliveriesFacts = consolePage({
  path: '/integrations/deliveries',
  permission: 'integrations.read',
  kinds: ['partner'],
  title: 'Integrations',
  nav: partnerNav('integrations', { label: 'Deliveries', index: 1 }),
});

export const partnerDocsFacts = consolePage({
  path: '/integrations/docs',
  permission: 'integrations.read',
  kinds: ['partner'],
  feature: 'api',
  title: 'Integrations',
  nav: partnerNav('integrations', { label: 'API docs', index: 3 }),
});

export const partnerDomainsFacts = consolePage({
  path: '/domains',
  permission: 'domains.read',
  kinds: ['partner'],
  title: 'Domains',
  nav: partnerNav('domains'),
});

export const partnerEventsFacts = consolePage({
  path: '/events',
  permission: 'events.read',
  kinds: ['partner'],
  title: 'Events',
  nav: partnerNav('events'),
});

export const partnerGoalsFacts = consolePage({
  path: '/goals',
  permission: 'goals.read',
  kinds: ['partner'],
  title: 'Goals',
  nav: partnerNav('goals'),
});

export const partnerIntegrationsFacts = consolePage({
  path: '/integrations',
  permission: 'integrations.read',
  kinds: ['partner'],
  title: 'Integrations',
  nav: partnerNav('integrations', { label: 'Integrations', index: 0 }),
});

export const partnerLandingsFacts = consolePage({
  path: '/links/landings',
  permission: 'links.read',
  kinds: ['partner'],
  title: 'Links',
  nav: partnerNav('links', { label: 'Landings', index: 1 }),
});

export const partnerLinksFacts = consolePage({
  path: '/links',
  permission: 'links.read',
  kinds: ['partner'],
  title: 'Links',
  nav: partnerNav('links', { label: 'Links', index: 0 }),
});

export const partnerMembersFacts = consolePage({
  path: '/members',
  permission: 'members.read',
  kinds: ['partner'],
  title: 'Members',
  nav: partnerNav('members'),
});

export const partnerOverviewFacts = consolePage({
  path: '/',
  permission: 'overview.read',
  kinds: ['partner'],
  title: 'Overview',
  nav: partnerNav('overview'),
});

export const partnerPaymentsFacts = consolePage({
  path: '/payments',
  permission: 'payments.read',
  feature: 'payments',
  kinds: ['partner'],
  title: 'Payments',
  nav: partnerNav('payments'),
});

export const partnerRealtimeFacts = consolePage({
  path: '/realtime',
  permission: 'overview.read',
  kinds: ['partner'],
  title: 'Realtime',
  nav: partnerNav('realtime'),
});

export const partnerSessionsFacts = consolePage({
  path: '/settings/sessions',
  permission: null,
  kinds: ['partner'],
  title: 'Settings',
  description: 'Your language, your time and the devices signed in here.',
  nav: partnerNav('settings', { label: 'Sessions', index: 1 }),
});

export const partnerSettingsFacts = consolePage({
  path: '/settings',
  permission: null,
  kinds: ['partner'],
  title: 'Settings',
  description: 'Your language, your time and the devices signed in here.',
  nav: partnerNav('settings', { label: 'General', index: 0 }),
});

export const partnerSettlementsFacts = consolePage({
  path: '/settlements',
  permission: 'settlements.read',
  kinds: ['partner'],
  title: 'Settlements',
  nav: partnerNav('settlements'),
});

export const partnerUsersFacts = consolePage({
  path: '/users',
  permission: 'users.read',
  kinds: ['partner'],
  title: 'Users',
  nav: partnerNav('users'),
});
