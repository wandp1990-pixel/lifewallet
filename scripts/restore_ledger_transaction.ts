// Operator only. Validate arguments and the target before importing lib/db,
// since opening a missing file with the libSQL client would create it.
import { stat } from 'node:fs/promises'
import { parseArgs } from 'node:util'

async function main() {
  const { values, tokens } = parseArgs({
    options: {
      'audit-id': { type: 'string' },
      'request-id': { type: 'string' },
      apply: { type: 'boolean' },
    },
    tokens: true,
  })
  const seen = new Set<string>()
  for (const token of tokens) {
    if (token.kind !== 'option' || seen.has(token.name)) throw new Error('Unexpected or repeated argument')
    seen.add(token.name)
  }
  const auditId = values['audit-id']
  const requestId = values['request-id']
  const validId = (id: string) => id.length > 0 && id.trim() === id && !id.startsWith('-')
  if (!auditId || !validId(auditId)) throw new Error('A deletion --audit-id is required')
  if (requestId !== undefined && (!validId(requestId) || requestId.length > 200))
    throw new Error('Invalid --request-id')
  if (values.apply && !requestId) throw new Error('--apply requires a stable --request-id')

  const url = process.env.TURSO_DATABASE_URL
  if (!url?.trim() || url === ':memory:')
    throw new Error('Explicit TURSO_DATABASE_URL required. No .env files are loaded.')
  if (/^file:/i.test(url)) {
    const path = url.slice(5).replace(/^\/\/(?:localhost)?(?=\/)/i, '')
    if (/[?#]/.test(path) || path.startsWith('//')) throw new Error('Use a plain local file URL')
    const local = decodeURIComponent(path)
    if (local === ':memory:') throw new Error('In-memory recovery is not supported')
    const file = await stat(local).catch(() => null)
    if (!file?.isFile() || !file.size) throw new Error('An existing, non-empty database file is required')
  }

  const { default: db } = await import('../lib/db')
  try {
    const { ledgerWrite, restoreTransaction, previewTransactionRecovery } = await import('../lib/ledger-service')
    if (!values.apply || !requestId) {
      const audit = await previewTransactionRecovery(auditId)
      console.log(JSON.stringify({
        dry_run: true,
        audit,
        next: 'Check a backup, current balances and recurring periods before applying with a stable request ID.',
      }))
      return
    }
    const result = await ledgerWrite(
      'operator.restore_transaction',
      requestId,
      { audit_id: auditId },
      (tx) => restoreTransaction(tx, requestId, auditId),
    )
    console.log(JSON.stringify(result))
  } finally {
    db.close()
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Recovery failed')
  process.exitCode = 1
})
