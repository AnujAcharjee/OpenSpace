"use client"

import { useMemo, useState, useEffect, Suspense } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import axios from "axios"
import useAppStore from "@/stores/app-store"
import { IconShieldCheck, IconLoader2 } from "@tabler/icons-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { pramaanAuthApiUrl, googleAuthApiUrl, usersApiUrl } from "@/constants/apiUrls"
import { AppIcon } from "@/components/AppIcon"

function buildAuthUrl(baseUrl: string, returnUrl?: string | null) {
  const base = baseUrl.startsWith("http")
    ? baseUrl
    : typeof window !== "undefined"
      ? `${window.location.origin}${baseUrl}`
      : `http://localhost:3000${baseUrl}`
  const url = new URL(base)
  url.searchParams.set("mode", "signin")
  if (returnUrl) {
    url.searchParams.set("returnUrl", returnUrl)
  }
  return url.toString()
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  )
}

function SignInContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const error = searchParams.get("error")
  const returnUrl = searchParams.get("returnUrl")

  const resetAppState = useAppStore((s) => s.resetAppState)
  const hydrateUserState = useAppStore((s) => s.hydrateUserState)
  const hasHydrated = useAppStore((s) => s.hasHydrated)

  const [loadingProvider, setLoadingProvider] = useState<"google" | "pramaan" | null>(null)

  const googleSigninUrl = useMemo(() => buildAuthUrl(googleAuthApiUrl, returnUrl), [returnUrl])
  const signinUrl = useMemo(() => buildAuthUrl(pramaanAuthApiUrl, returnUrl), [returnUrl])

  useEffect(() => {
    let isMounted = true

    // Verify session with the backend (inspects the accessToken cookie)
    // rather than blindly trusting local client storage
    const verifySession = async () => {
      try {
        const res = await axios.get(`${usersApiUrl}/hydrate`, {
          withCredentials: true,
          timeout: 5000,
        })
        if (!isMounted) return

        if (res.data?.data?.user) {
          const verifiedUser = res.data.data.user
          hydrateUserState({
            user: verifiedUser,
            rooms: res.data.data.rooms ?? [],
          })
          const destination = returnUrl
            ? decodeURIComponent(returnUrl)
            : `/@${encodeURIComponent(verifiedUser.username)}`
          router.replace(destination)
        } else {
          resetAppState()
        }
      } catch {
        if (isMounted) {
          // Token is missing, expired, or invalid. Wipe stale cached user from storage
          resetAppState()
        }
      }
    }

    void verifySession()

    return () => {
      isMounted = false
    }
  }, [returnUrl, router, hydrateUserState, resetAppState])

  function handleNavigate(provider: "google" | "pramaan", url: string) {
    setLoadingProvider(provider)
    window.location.href = url
  }

  return (
    <div className="relative flex min-h-svh w-full items-center justify-center overflow-hidden bg-paper px-6 py-16 text-ink">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(212,160,61,0.08)_0%,transparent_60%)]" />

      <Card className="relative w-full max-w-md border border-[#d4a03d]/35 dark:border-line bg-paper shadow-lg rounded-[var(--radius-sketch-lg)] px-1 sm:px-2">
        <CardHeader className="space-y-3.5 pb-2 pt-7 text-center items-center">
          <CardTitle className="flex items-center justify-center">
            <AppIcon size="md" />
          </CardTitle>

          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink">Welcome back</h1>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col items-center justify-center space-y-5 pt-4 pb-7">
          {error && (
            <div className="w-full rounded-[var(--radius-sketch-sm)] border border-[var(--pencil-coral)]/40 bg-[var(--pencil-coral-soft)] px-4 py-2.5 text-xs text-[var(--pencil-coral)]">
              {error}
            </div>
          )}

          <div className="grid w-full gap-3">
            <Button
              size="lg"
              variant="outline"
              className="h-11 rounded-[var(--radius-sketch-sm)] border border-[var(--line-strong)] bg-[var(--surface)] text-[13px] font-semibold text-ink cursor-pointer shadow-xs transition-all hover:bg-[var(--surface-hover)] hover:border-[var(--ink-muted)] hover:-translate-y-[1px]"
              disabled={loadingProvider !== null}
              onClick={() => handleNavigate("google", googleSigninUrl)}
            >
              {loadingProvider === "google" ? (
                <>
                  <IconLoader2 className="mr-2 size-4 animate-spin" />
                  Connecting to Google…
                </>
              ) : (
                <>
                  <GoogleIcon className="mr-2 size-4 shrink-0" />
                  Continue with Google
                </>
              )}
            </Button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-dashed border-[var(--line-strong)]/80" />
              <span className="mx-3 shrink-0 text-[10px] font-semibold uppercase tracking-widest text-ink-subtle">
                or
              </span>
              <div className="flex-grow border-t border-dashed border-[var(--line-strong)]/80" />
            </div>

            <Button
              size="lg"
              variant="outline"
              className="h-11 rounded-[var(--radius-sketch-sm)] border border-[var(--line-strong)] bg-[var(--surface)] text-[13px] font-semibold text-ink cursor-pointer shadow-xs transition-all hover:bg-[var(--surface-hover)] hover:border-[var(--ink-muted)] hover:-translate-y-[1px]"
              disabled={loadingProvider !== null}
              onClick={() => handleNavigate("pramaan", signinUrl)}
            >
              {loadingProvider === "pramaan" ? (
                <>
                  <IconLoader2 className="mr-2 size-4 animate-spin" />
                  Connecting to Pramaan…
                </>
              ) : (
                <>
                  <IconShieldCheck className="mr-2 size-4 shrink-0 text-[var(--pencil-teal)]" />
                  Continue with Pramaan
                </>
              )}
            </Button>
          </div>

          <div className="w-full pt-1">
            <div className="space-y-1 rounded-[var(--radius-sketch-sm)] border border-line bg-paper-subtle px-3.5 py-2.5">
              <p className="flex items-center gap-1.5">
                <IconShieldCheck className="size-4 text-[var(--pencil-green)]" />
                <span className="font-display text-xs font-semibold text-ink">
                  Secure sign-in
                </span>
              </p>
              <p className="text-[11px] leading-relaxed text-ink-muted">
                Your session is protected with encrypted authentication.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <div className="relative flex min-h-svh w-full items-center justify-center bg-paper">
          <IconLoader2 className="size-8 animate-spin text-[var(--pencil-teal)]" />
        </div>
      }
    >
      <SignInContent />
    </Suspense>
  )
}
