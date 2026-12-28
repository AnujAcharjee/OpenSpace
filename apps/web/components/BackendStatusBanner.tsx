"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import axios from "axios"
import { IconCloudOff, IconRefresh, IconX } from "@tabler/icons-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { apiGatewayUrl, healthApiUrl } from "@/constants/apiUrls"
import { cn } from "@/lib/utils"

type FailureKind = "gateway" | "upstream"

const HEALTH_TIMEOUT_MS = 4000
const HEALTH_INTERVAL_MS = 30_000
const RETRY_INTERVAL_MS = 8000

function isBackendUrl(url?: string): boolean {
  if (!url) return false
  return url.startsWith(apiGatewayUrl) || url.startsWith("/api/")
}

export function BackendStatusBanner() {
  const [failureKind, setFailureKind] = useState<FailureKind | null>(null)
  const isBackendDown = failureKind !== null
  const [isChecking, setIsChecking] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(RETRY_INTERVAL_MS / 1000)
  const activeCheck = useRef<AbortController | null>(null)
  const wasDown = useRef(false)

  const reportConnection = useCallback((failure: FailureKind | null) => {
    // A newer API result takes precedence over a pending health probe.
    activeCheck.current?.abort()
    activeCheck.current = null
    setIsChecking(false)
    if (!failure && wasDown.current) {
      toast.success("Back online", { duration: 2500, position: "top-center" })
      setDismissed(false)
      setSecondsLeft(RETRY_INTERVAL_MS / 1000)
    }
    wasDown.current = failure !== null
    setFailureKind(failure)
  }, [])

  const checkHealth = useCallback(async () => {
    if (activeCheck.current) return
    const controller = new AbortController()
    activeCheck.current = controller
    setIsChecking(true)
    setSecondsLeft(RETRY_INTERVAL_MS / 1000)
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS)
    let failure: FailureKind | null = "gateway"

    try {
      const res = await fetch(healthApiUrl, {
        credentials: "omit",
        cache: "no-store",
        signal: controller.signal,
      })

      failure = "upstream"
      if (res.ok && (await res.json()).status === "ok") failure = null
    } catch {
      // A timeout or network error leaves the gateway unreachable.
    } finally {
      clearTimeout(timer)
    }
    if (activeCheck.current !== controller) return
    activeCheck.current = null
    reportConnection(failure)
  }, [reportConnection])

  useEffect(() => {
    const interceptorId = axios.interceptors.response.use(
      (response) => {
        if (isBackendUrl(response.config?.url)) {
          reportConnection(null)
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
            reportConnection("gateway")
          } else if (
            error.response.status === 502 ||
            error.response.status === 503 ||
            error.response.status === 504
          ) {
            reportConnection("upstream")
          }
        }

        return Promise.reject(error)
      }
    )

    void checkHealth()

    return () => {
      axios.interceptors.response.eject(interceptorId)
      activeCheck.current?.abort()
      activeCheck.current = null
    }
  }, [checkHealth, reportConnection])

  useEffect(() => {
    if (isChecking) return

    const checkWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void checkHealth()
      }
    }

    const interval = isBackendDown ? RETRY_INTERVAL_MS : HEALTH_INTERVAL_MS
    const retry = setInterval(checkWhenVisible, interval)
    let countdown: ReturnType<typeof setInterval> | undefined
    if (isBackendDown && !dismissed) {
      const deadline = Date.now() + interval
      countdown = setInterval(() => {
        setSecondsLeft(Math.max(1, Math.ceil((deadline - Date.now()) / 1000)))
      }, 1000)
    }

    window.addEventListener("online", checkWhenVisible)
    document.addEventListener("visibilitychange", checkWhenVisible)

    return () => {
      clearInterval(retry)
      clearInterval(countdown)
      window.removeEventListener("online", checkWhenVisible)
      document.removeEventListener("visibilitychange", checkWhenVisible)
    }
  }, [isBackendDown, isChecking, dismissed, checkHealth])

  if (!isBackendDown || dismissed) return null

  return (
    <div
      className="fixed top-[max(5.5rem,env(safe-area-inset-top))] left-1/2 z-[100] flex w-[calc(100%-1.5rem)] max-w-[29rem] -translate-x-1/2 items-center gap-2 rounded-[var(--radius-sketch-lg)] border border-[var(--pencil-coral)]/40 bg-surface p-3 text-ink shadow-lg sm:gap-3 sm:pl-4"
    >
      <div className="hidden size-10 shrink-0 place-items-center rounded-xl bg-[var(--pencil-coral-soft)] text-[var(--pencil-coral)] min-[370px]:grid">
        <IconCloudOff aria-hidden="true" size={22} stroke={1.8} />
      </div>
      <div className="min-w-0 flex-1">
        <p role="alert" className="text-sm font-semibold tracking-tight">
          {failureKind === "upstream" ? "OpenSpace is temporarily unavailable" : "Can’t reach OpenSpace"}
          <span className="sr-only">. We’ll retry automatically.</span>
        </p>
        <p aria-hidden="true" className="mt-0.5 text-xs text-ink-muted tabular-nums">
          {isChecking ? "Reconnecting…" : `Retrying in ${secondsLeft}s`}
        </p>
      </div>
      <Button
        variant="ghost"
        onClick={() => void checkHealth()}
        disabled={isChecking}
        aria-busy={isChecking}
        className="h-10 shrink-0 gap-1.5 rounded-xl bg-accent px-3 text-accent-foreground hover:bg-accent/70 hover:text-accent-foreground"
      >
        <IconRefresh aria-hidden="true" className={cn("size-4", isChecking && "motion-safe:animate-spin")} />
        Retry
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Dismiss connection alert"
        onClick={() => setDismissed(true)}
        className="shrink-0 rounded-full"
      >
        <IconX aria-hidden="true" size={17} />
      </Button>
    </div>
  )
}
