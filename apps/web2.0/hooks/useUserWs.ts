"use client"

import { useEffect, useRef } from "react"
import type { UserRecord } from "@repo/validation"
import { wsClient } from "@/ws"

export function useUserWs(user: UserRecord | null) {
  const { id, username, email } = user ?? {}
  const currentUserIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (!id || !username || !email) {
      if (currentUserIdRef.current) {
        wsClient.close()
        currentUserIdRef.current = null
      }
      return
    }

    if (currentUserIdRef.current !== id || !wsClient.isOpen()) {
      currentUserIdRef.current = id
      wsClient.connect({ id, username, email })
    }

    return () => {
      // Intentionally keep connection open across soft navigation within the session
    }
  }, [id, username, email])
}
