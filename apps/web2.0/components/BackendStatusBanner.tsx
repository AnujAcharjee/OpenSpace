"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import axios from "axios"
import { IconCloudOff, IconRefresh } from "@tabler/icons-react"
import { apiGatewayUrl, healthApiUrl, usersApiUrl } from "@/constants/apiUrls"
import { cn } from "@/lib/utils"

type FailureKind = "gateway" | "upstream"

const HEALTH_TIMEOUT_MS = 4000
const RETRY_INTERVAL_MS = 8000

function isBackendUrl(url?: string): boolean {
  if (!url) return false
  return url.startsWith(apiGatewayUrl) || url.startsWith("/api/")
}

export function BackendStatusBanner() {
  const [isBackendDown, setIsBackendDown] = useState(false)
  const [isChecking, setIsChecking] = useState(false)
  const failureKindRef = useRef<FailureKind>("gateway")
  const checkingRef = useRef(false)

  const checkHealth = useCallback(async () => {
    if (checkingRef.current) return
    checkingRef.current = true
    setIsChecking(true)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS)

    try {
      const targetUrl =
        failureKindRef.current === "upstream"
          ? `${usersApiUrl}/hydrate`
          : healthApiUrl

      const res = await fetch(targetUrl, {
        method: "GET",
        credentials: failureKindRef.current === "upstream" ? "include" : "omit",
        cache: "no-store",
        signal: controller.signal,
      })

      // Any non-5xx response proves the backend is reachable
      if (res.status < 500) {
        setIsBackendDown(false)
        failureKindRef.current = "gateway"
      } else {
        failureKindRef.current = res.status >= 502 ? "upstream" : "gateway"
        setIsBackendDown(true)
      }
    } catch {
      failureKindRef.current = "gateway"
      setIsBackendDown(true)
    } finally {
      clearTimeout(timer)
      checkingRef.current = false
      setIsChecking(false)
    }
  }, [])

  useEffect(() => {
    const interceptorId = axios.interceptors.response.use(
      (response) => {
        if (isBackendUrl(response.config?.url)) {
          setIsBackendDown(false)
          failureKindRef.current = "gateway"
        }
        return response
      },
      (error) => {
        if (axios.isCancel(error)) {
          return Promise.reject(error)
        }

        const url = axios.isAxiosError(error) ? error.config?.url : undefined
        if (isBackendUrl(url)) {
          if (!error.response) {
            failureKindRef.current = "gateway"
            setIsBackendDown(true)
          } else if (
            error.response.status === 502 ||
            error.response.status === 503 ||
            error.response.status === 504
          ) {
            failureKindRef.current = "upstream"
            setIsBackendDown(true)
          } else if (error.response.status < 500) {
            setIsBackendDown(false)
            failureKindRef.current = "gateway"
          }
        }

        return Promise.reject(error)
      }
    )

    // eslint-disable-next-line react-hooks/set-state-in-effect -- Start the initial network health check after the interceptor is installed.
    void checkHealth()

    return () => {
      axios.interceptors.response.eject(interceptorId)
    }
  }, [checkHealth])

  useEffect(() => {
    if (!isBackendDown) return

    const interval = setInterval(() => {
      void checkHealth()
    }, RETRY_INTERVAL_MS)

    const handleOnline = () => {
      void checkHealth()
    }

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void checkHealth()
      }
    }

    window.addEventListener("online", handleOnline)
    document.addEventListener("visibilitychange", handleVisibility)

    return () => {
      clearInterval(interval)
      window.removeEventListener("online", handleOnline)
      document.removeEventListener("visibilitychange", handleVisibility)
    }
  }, [isBackendDown, checkHealth])

  if (!isBackendDown) return null

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed top-3 left-1/2 z-[100] w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 animate-in fade-in slide-in-from-top-2 duration-200"
    >
      <div className="flex items-center gap-3 rounded-[14px_11px_15px_12px] border border-[var(--pencil-coral)] bg-surface px-3.5 py-2.5 text-ink shadow-md">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-[8px_6px_9px_7px] bg-[var(--pencil-coral-soft)] text-[var(--pencil-coral)]">
          <IconCloudOff className="size-4.5" stroke={1.8} />
        </div>

        <div className="min-w-0 flex-1">
          <p className="font-display text-sm font-semibold leading-tight text-ink">
            Backend service is down
          </p>
          <p className="mt-0.5 text-xs leading-snug text-ink-muted">
            Unable to communicate with OpenSpace servers. Please try again later.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void checkHealth()}
          disabled={isChecking}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px_6px_9px_7px] border border-line-strong bg-paper-subtle px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          <IconRefresh
            className={cn("size-3.5 text-[var(--pencil-coral)]", isChecking && "animate-spin")}
            stroke={1.8}
          />
          <span>{isChecking ? "Checking" : "Retry"}</span>
        </button>
      </div>
    </div>
  )
}
