import { errorType } from './lib/auth-log'

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      const { initDb } = await import('./lib/db')
      await initDb()
    } catch (error) {
      // Every ledger request prepares the database again. A server that fails here instead
      // answers 500 until it restarts and prints the database address each time.
      console.error('[db] Start-up check failed', errorType(error))
    }
  }
}
