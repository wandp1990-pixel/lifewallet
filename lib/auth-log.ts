// The message of an error can carry a statement, an address or a request. Log its type only.
export function errorType(error: unknown) {
  if (!(error instanceof Error)) return ''
  const { code } = error as { code?: unknown }
  return typeof code === 'string' ? error.name + ' ' + code : error.name
}

// An auth message can carry an email address, a link with a login code or a token.
export function logAuthEvent(level: 'debug' | 'info' | 'warn' | 'error', event: unknown, ...details: unknown[]) {
  const name = typeof event === 'string' ? event.split(/[:"`\n]/, 1)[0].trim() : ''
  console[level](['[auth]', name, ...[event, ...details].map(errorType)].filter(Boolean).join(' '))
}
