import { describe, expect, it } from 'vitest';
import { mailEvent, senderDomain, subjectSlug } from '../../../../src/status/index.mts';

describe('mailEvent', () => {
  it('keys a mail by sender domain and subject and keeps its Message-ID', () => {
    const event = mailEvent({ from: 'Alerts@Mon.Example.com', to: 'alerts@example.com', subject: '[FIRING:2] DiskFull api-1', text: ' Disk full. ', messageId: '<m1@example.com>' });
    expect(event).toEqual({
      source: 'mail',
      key: 'mail.mon.example.com.firing-diskfull-api-1',
      severity: 'warning',
      state: 'firing',
      title: '[FIRING:2] DiskFull api-1',
      body: 'Disk full.',
      labels: { from: 'Alerts@Mon.Example.com', to: 'alerts@example.com' },
      mail: { from: 'Alerts@Mon.Example.com', subject: '[FIRING:2] DiskFull api-1', messageId: '<m1@example.com>' },
    });
  });

  it('gives a mail with no subject and no text a title and no body', () => {
    const event = mailEvent({ from: 'x', to: '', subject: '  ', text: '', messageId: 'id-1' });
    expect([event.key, event.title, event.body, event.labels]).toEqual(['mail.unknown.no-subject', '(no subject)', undefined, { from: 'x' }]);
  });
});

describe('subjectSlug', () => {
  it.each([
    ['Re: Fwd: Backup failed', 'backup-failed'],
    ['[FIRING:1] A', 'firing-a'],
    ['[RESOLVED:3] A', 'resolved-a'],
    ['!!!', 'no-subject'],
  ])('turns %s into %s', (subject, slug) => {
    expect(subjectSlug(subject)).toBe(slug);
  });
});

describe('senderDomain', () => {
  it('reads the domain of an address in angle brackets', () => {
    expect(senderDomain('Ops <ops@Example.org>')).toBe('example.org');
  });
});
