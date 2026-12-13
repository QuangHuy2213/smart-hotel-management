import { test } from 'node:test';
import assert from 'node:assert/strict';
import { smtpAllowlist, smtpRecipientAllowed } from '../src/mail/smtp-policy.ts';
test('normal mode permits delivery when no allowlist is configured',()=>{
  assert.equal(smtpRecipientAllowed('', 'customer@example.com'),true);
});
test('demo mode accepts only explicitly allowed mailboxes, case-insensitive',()=>{
  const raw=' Demo@example.com, second@example.com, ';
  assert.deepEqual(smtpAllowlist(raw),['demo@example.com','second@example.com']);
  assert.equal(smtpRecipientAllowed(raw,'DEMO@example.com'),true);
  assert.equal(smtpRecipientAllowed(raw,'demo+other@example.com'),false);
  assert.equal(smtpRecipientAllowed(raw,'customer@example.com'),false);
});
