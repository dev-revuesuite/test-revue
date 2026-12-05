// Hands out Cloudflare Turnstile tokens to the auth forms. A token works for
// one Supabase request only, so after one is used the widget is reset to get a
// fresh one the next time a form asks. No DOM here, so it is unit-tested.

export class CaptchaTimeoutError extends Error {
  constructor() {
    super("Please complete the security check, then try again.")
    this.name = "CaptchaTimeoutError"
  }
}

/** Cloudflare's check itself failed in this browser (often a privacy shield or ad blocker). */
export class CaptchaFailedError extends Error {
  constructor() {
    super(
      "The security check failed in this browser. Turn off ad blockers or privacy shields for this page, or try another browser, then try again."
    )
    this.name = "CaptchaFailedError"
  }
}

type Waiter = { resolve: (token: string) => void; reject: (error: Error) => void }

export class CaptchaTokens {
  private token: string | null = null
  private used = false
  /** The widget reported an error and hasn't issued a token since. */
  private failed = false
  private waiters: Waiter[] = []

  /** `reset` asks the widget for a new token. */
  constructor(private readonly reset: () => void) {}

  /** The widget issued a token. */
  issue(token: string) {
    this.failed = false
    const waiter = this.waiters.shift()
    if (!waiter) {
      this.token = token
      return
    }
    this.used = true
    waiter.resolve(token)
    if (this.waiters.length > 0) {
      this.used = false
      this.reset()
    }
  }

  /** The widget's token expired; a new one will be issued. */
  clear() {
    this.token = null
  }

  /** The check failed. Waiting requests stop now instead of hanging until the timeout. */
  fail() {
    this.token = null
    this.failed = true
    const waiters = this.waiters
    this.waiters = []
    for (const waiter of waiters) waiter.reject(new CaptchaFailedError())
  }

  /** A token for one request. Waits for the widget if none is ready yet. */
  take(timeoutMs: number): Promise<string> {
    if (this.token) {
      const token = this.token
      this.token = null
      this.used = true
      return Promise.resolve(token)
    }
    // After a used token or a failed check, ask the widget to run again.
    if (this.used || this.failed) {
      this.used = false
      this.failed = false
      this.reset()
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        resolve: (token) => {
          clearTimeout(timer)
          resolve(token)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      }
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter)
        reject(new CaptchaTimeoutError())
      }, timeoutMs)
      this.waiters.push(waiter)
    })
  }
}
