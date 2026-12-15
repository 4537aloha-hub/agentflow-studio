const MAX_LOG_LENGTH = 512;

const ANSI_ESCAPE_PATTERN = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;?]*[ -/]*[@-~]`, 'g');

/**
 * Strips ANSI escapes, CRLF and C0/C1 control characters and redacts embedded credentials
 * so untrusted strings or connection errors cannot forge log lines or leak secrets.
 */
export function sanitizeLogMessage(raw: string, maxLength = MAX_LOG_LENGTH): string {
  // Remove ANSI escape sequences (CSI / OSC)
  const withoutAnsi = raw.replace(ANSI_ESCAPE_PATTERN, '');
  // Replace control characters (including CR/LF/NUL) with spaces to prevent log injection
  let singleLine = '';
  for (let i = 0; i < withoutAnsi.length; i += 1) {
    const code = withoutAnsi.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      singleLine += ' ';
    } else {
      singleLine += withoutAnsi[i]!;
    }
  }

  const redacted = singleLine
    .replace(
      /(postgres(?:ql)?|rediss?|https?):\/\/([^/\s:@]*):([^/\s@]+)@/gi,
      '$1://$2:[REDACTED]@',
    )
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[REDACTED]')
    .replace(/\b(af_app_|sk-)[A-Za-z0-9_-]{8,}\b/g, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();

  if (redacted.length <= maxLength) return redacted;
  return `${redacted.slice(0, maxLength)}...[truncated]`;
}
