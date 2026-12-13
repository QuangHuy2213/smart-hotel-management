/** Empty allowlist means normal production delivery. For demos, configure owned test addresses only. */
export function smtpAllowlist(raw: string): string[] {
  return raw.split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
}
export function smtpRecipientAllowed(raw: string, recipient: string): boolean {
  const allowed = smtpAllowlist(raw);
  return allowed.length === 0 || allowed.includes(recipient.trim().toLowerCase());
}
