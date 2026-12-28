"use client"

import { useEffect } from "react"
import Image from "next/image"
import Link from "next/link"
import { IconFileTypePdf, IconHeartFilled, IconMaximize, IconSparkles } from "@tabler/icons-react"
import { useHydrate } from "@/hooks/useHydrate"
import { AppIcon } from "@/components/AppIcon"
import { ThemeToggleButton } from "@/components/theme-toggle"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import lightDashboard from "@/public/chat-dashboard.png"
import darkDashboard from "@/public/chat-dashboard-dark.png"

const buttonStyle =
  "inline-flex min-h-12 items-center justify-center rounded-full bg-[#233b58] px-8 text-sm font-semibold text-[#fcfaf6] shadow-sm hover:bg-[#345574] dark:bg-[#cbdceb] dark:text-[#152636] dark:hover:bg-[#e2effb]"

function HeroIllustrations() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 mx-auto max-w-7xl select-none">
      <svg viewBox="0 0 260 190" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
        className="absolute top-[31%] left-[1%] hidden w-[20%] text-[#547aa6] md:block dark:text-[#8eb2da]">
        <path d="M2 150C48 189 130 169 119 125C109 85 59 121 91 147C121 171 169 127 179 90" strokeDasharray="5 8" strokeWidth="2" />
        <path d="M130 55Q184 30 235 18L202 100L176 72L162 88L158 66Z" fill="#cbdceb" />
        <path d="M130 55L235 18L158 66Z" fill="#f8f5ed" />
        <path d="M162 88L169 65L235 18M169 65L176 72" />
        <path d="M195 98l-5 11m17-2 2 8m7-16 8 5" stroke="#c5994a" />
      </svg>
      <svg viewBox="0 0 180 160" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"
        className="absolute top-[28%] right-[6%] hidden w-[13%] rotate-9 text-[#557ca6] md:block dark:text-[#91b5db]">
        <path d="M75 74C82 48 143 49 147 86Q150 103 136 113L141 134L118 121C87 126 63 105 75 74Z" fill="#f6dfb1" stroke="#b6883f" />
        <path d="M27 68C19 21 111 9 119 61C125 88 91 101 64 97L41 114L44 91Q29 84 27 68Z" fill="#dce8f3" />
        <path d="M118 28l6-15m6 22 13-10m-6 20 15-3" />
        {[52, 72, 92].map((x) => <circle key={x} cx={x} cy="65" r="3" fill="#547aa6" />)}
      </svg>
      <IconSparkles className="absolute top-[15%] left-[19%] size-9 -rotate-12 text-[#c69947] max-md:top-6 max-md:left-[9%] max-md:size-6" />
      <IconSparkles className="absolute right-[23%] bottom-[20%] size-7 rotate-12 text-primary max-md:right-[9%] max-md:size-5" />
    </div>
  )
}

function DashboardImage({ className }: { className: string }) {
  const alt = "The Hoomies group planning dinner in OpenSpace, alongside recent chats"
  return (
    <>
      <Image src={lightDashboard} alt={alt} unoptimized className={`${className} dark:hidden`} />
      <Image src={darkDashboard} alt={alt} unoptimized className={`${className} hidden dark:block`} />
    </>
  )
}

function DashboardPreview() {
  return (
    <section id="preview" aria-label="Chat preview" className="relative mx-auto w-[94%] max-w-6xl scroll-mt-6 sm:w-[86%]">
      <div aria-hidden="true" className="absolute -inset-x-[15%] -inset-y-[20%] -z-10 bg-[radial-gradient(ellipse,var(--pencil-blue-soft)_20%,transparent_70%)]" />
      <Dialog>
        <DialogTrigger asChild>
          <button type="button" aria-label="Enlarge chat preview" className="relative block w-full cursor-zoom-in rounded-2xl border border-line-strong/75 bg-surface p-1 shadow-[0_22px_60px_-20px_rgba(37,57,78,0.32)] sm:rounded-[28px] sm:p-2">
            <DashboardImage className="w-full rounded-xl sm:rounded-[20px]" />
            <span className="absolute right-3 bottom-3 rounded-full border border-line bg-surface p-2 text-ink-muted shadow-sm sm:right-5 sm:bottom-5">
              <IconMaximize size={17} />
            </span>
          </button>
        </DialogTrigger>
        <DialogContent aria-describedby={undefined} className="max-h-[94dvh] max-w-[96vw] grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:max-w-[min(96vw,1872px)]">
          <DialogTitle className="px-2 py-1">Chat preview</DialogTitle>
          <div tabIndex={0} className="max-h-[calc(94dvh-5rem)] overflow-auto rounded-xl">
            <DashboardImage className="w-full min-w-[1050px] max-w-none" />
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}

function Features() {
  const card = "flex flex-col rounded-[24px] border border-line bg-surface p-6 sm:p-8"
  const heading = "text-xl tracking-tight font-semibold"
  const description = "mt-2 text-sm leading-relaxed text-ink-muted"
  const bubble = "w-fit rounded-2xl border border-line bg-paper px-4 py-2.5 text-sm shadow-2xs"

  return (
    <section id="features" className="mx-auto max-w-5xl scroll-mt-10 px-5 pt-20 sm:pt-28">
      <h2 className="mb-10 text-center text-4xl font-semibold tracking-[-0.05em] sm:text-5xl">
        From DMs to <em className="font-(family-name:--font-display) font-medium text-[#5379a5] dark:text-[#96bce6]">group chats.</em>
      </h2>
      <div className="grid gap-4 md:grid-cols-5">
        <article className={`${card} md:col-span-3`}>
          <h3 className={heading}>Real-time messages</h3>
          <p className={description}>Find a friend by username and start a private chat.</p>
          <div className="mt-auto flex flex-col gap-2 pt-7 sm:px-5">
            <span className={`${bubble} rounded-bl-sm`}>Coffee before class?</span>
            <span className="self-end rounded-2xl rounded-br-sm bg-accent px-4 py-2.5 text-sm text-accent-foreground">Meet you at 9 ☕</span>
          </div>
        </article>
        <article className={`${card} md:col-span-2`}>
          <h3 className={heading}>Group chats</h3>
          <p className={description}>Bring everyone together for weekend plans or a team project.</p>
          <div aria-hidden="true" className="mt-auto flex items-center justify-center -space-x-2 pt-7">
            {["bg-[#cbdceb]", "bg-[#f2d6c2]", "bg-[#d4e6d7]", "bg-[#f4e0ac]"].map((color, index) => (
              <span key={color} className={`grid size-14 place-items-center rounded-full border-4 border-surface font-semibold text-[#253b50] ${color}`}>
                {"RMMZ"[index]}
              </span>
            ))}
            <IconHeartFilled className="ml-3 size-6 rotate-12 text-[var(--pencil-coral)]" />
          </div>
        </article>
        <article className={`${card} md:col-span-2`}>
          <h3 className={heading}>Direct replies</h3>
          <p className={description}>Quote a message so everyone knows which question you’re answering.</p>
          <div className={`${bubble} mt-6 self-center`}>
            <div className="mb-2 border-l-2 border-primary pl-2 text-xs text-ink-muted">Maya · What time is dinner?</div>
            Table’s booked for 8:45.
          </div>
        </article>
        <article className={`${card} md:col-span-3`}>
          <h3 className={heading}>Photos and PDFs</h3>
          <p className={description}>Drop a photo or a PDF into the conversation and add a caption.</p>
          <div className={`${bubble} mt-7 flex items-center gap-3 self-center`}>
            <IconFileTypePdf size={32} className="text-[var(--pencil-coral)]" />
            <span>Weekend itinerary.pdf</span>
          </div>
        </article>
      </div>
    </section>
  )
}

export default function HomePage() {
  const { user, hasHydrated, fetch } = useHydrate()

  useEffect(() => {
    if (hasHydrated) void fetch()
  }, [fetch, hasHydrated])

  const appUrl = user?.username ? `/@${encodeURIComponent(user.username)}` : "/signin"
  const action = user ? "Open chats" : "Start chatting"

  return (
    <div className="isolate min-h-svh w-full overflow-x-clip text-ink">
      <header className="border-b border-line-strong/50">
        <nav className="mx-auto flex h-17 max-w-7xl items-center justify-between px-5 sm:h-20 sm:px-10">
          <Link href="/"><AppIcon /></Link>
          <div className="absolute left-1/2 hidden -translate-x-1/2 gap-10 text-sm font-medium text-ink-muted sm:flex">
            <a href="#preview" className="hover:text-ink">Preview</a>
            <a href="#features" className="hover:text-ink">Features</a>
          </div>
          <div className="flex items-center gap-2 sm:gap-4">
            <ThemeToggleButton className="size-9 cursor-pointer rounded-full text-ink-muted hover:bg-surface-hover" />
            <Link href={appUrl} className="rounded-full border border-ink/30 px-4 py-2 text-sm font-semibold hover:bg-surface sm:px-6">
              {user ? "Open chats" : "Sign in"}
            </Link>
          </div>
        </nav>
      </header>
      <main>
        <section className="relative px-4 pt-16 pb-12 text-center sm:pt-20 sm:pb-16">
          <HeroIllustrations />
          <h1 className="relative text-[clamp(1.8rem,8.7vw,5.25rem)] leading-[1.08] font-semibold tracking-[-0.065em] md:text-[6.1vw] xl:text-[5.25rem]">
            Good conversations
            <br />
            <em className="relative inline-block font-(family-name:--font-display) text-[1.2em] leading-[1.04] font-medium tracking-[-0.05em] text-[#5379a5] dark:text-[#96bce6]">
              start here.
              <svg aria-hidden="true" viewBox="0 0 380 22" className="absolute -bottom-1 left-0 w-full fill-current opacity-70">
                <path d="M2 15Q167 -9 377 10Q383 13 374 14Q183 0 6 19Q-2 19 2 15M70 21Q201 5 331 17Q194 10 70 21" />
              </svg>
            </em>
          </h1>
          <p className="mx-auto mt-7 mb-7 max-w-[30rem] text-base leading-relaxed text-balance text-ink-muted sm:text-lg">
            Message friends, share photos, and make plans together in one place.
          </p>
          <Link href={appUrl} className={buttonStyle}>{action}</Link>
        </section>
        <DashboardPreview />
        <Features />
        <section id="about" className="px-6 py-20 text-center sm:py-28">
          <h2 className="mb-7 text-4xl font-semibold tracking-[-0.05em] text-balance sm:text-5xl">
            Your people are <em className="font-(family-name:--font-display) font-medium text-[#5379a5] dark:text-[#96bce6]">one message away.</em>
          </h2>
          <Link href={appUrl} className={buttonStyle}>{action}</Link>
        </section>
      </main>
      <footer className="mx-auto flex max-w-6xl items-center justify-between border-t border-line-strong/60 px-5 py-7 text-xs text-ink-muted">
        <Link href="/"><AppIcon size="sm" /></Link>
        <span>© 2026 OpenSpace</span>
      </footer>
    </div>
  )
}
