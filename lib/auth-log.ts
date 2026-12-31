// An auth message can carry an email address, a link with a login code or a token,
// and the error beside it a statement or a request. Log the event and error type only.
export function logAuthEvent(level: 'debug' | 'info' | 'warn' | 'error', event: unknown, ...details: unknown[]) {
  const name = typeof event === 'string' ? event.split(/[:"`\n]/, 1)[0].trim() : ''
  const errors = [event, ...details].flatMap(value => {
    if (!(value instanceof Error)) return []
    const code = (value as { code?: unknown }).code
    return typeof code === 'string' ? [value.name, code] : [value.name]
  })
  console[level](['[auth]', name, ...errors].filter(Boolean).join(' '))
}
