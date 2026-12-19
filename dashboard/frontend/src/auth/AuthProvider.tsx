import { useMemo, useState, type PropsWithChildren } from 'react'
import { AuthContext, type AuthContextValue } from './context'

const KEY = 'nv.user'

function readStored(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

/** Dummy auth: any email signs in. The session is remembered in localStorage. */
export function DummyAuthProvider({ children }: PropsWithChildren) {
  const [email, setEmail] = useState<string | null>(readStored)

  const value = useMemo<AuthContextValue>(
    () => ({
      isAuthenticated: email !== null,
      email,
      async login(next = 'you@example.com') {
        try {
          localStorage.setItem(KEY, next)
        } catch {
          /* storage unavailable: session lasts until reload */
        }
        setEmail(next)
      },
      async logout() {
        try {
          localStorage.removeItem(KEY)
        } catch {
          /* ignore */
        }
        setEmail(null)
      },
    }),
    [email],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
