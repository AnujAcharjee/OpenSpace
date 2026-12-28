import axios from "axios"
import type { AxiosResponse } from "axios"
import { chatApiUrl } from "@/constants/apiUrls"
import type { ChatHistoryMessage } from "@/hooks/useMessage"
import { wsClient } from "@/ws"
import { handlers } from "./handlers"

type RoomEvent = { type: string; payload: { roomId: string; sequence: string } }
type ReplayPage = { events: RoomEvent[]; after: string; through: string }
type Snapshot = { cursor: string; messages: ChatHistoryMessage[] }
const messageEvents = new Set(["chat_message", "message_updated", "message_deleted"])

export function syncActiveRoom(options: {
  roomId: string
  cursor?: string
  onCursor: (cursor: string) => void
  onSnapshot: (messages: ChatHistoryMessage[]) => void
  onResult: (error?: unknown) => void
}) {
  const { roomId, onCursor, onSnapshot, onResult } = options
  const controller = new AbortController()
  const url = `${chatApiUrl}/rooms/${encodeURIComponent(roomId)}`
  const config = { withCredentials: true, signal: controller.signal, timeout: 9000 }
  const buffer = new Map<bigint, RoomEvent>()
  let cursor = options.cursor
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let subscribed = false
  let revoked = false
  let rerun = false
  let failures = 0

  function advance(sequence: string) {
    cursor = sequence
    onCursor(sequence)
  }

  function apply(event: RoomEvent) {
    handlers[event.type]?.(event.payload)
    advance(event.payload.sequence)
  }

  function drain() {
    if (cursor === undefined) return
    for (const sequence of buffer.keys()) {
      if (sequence <= BigInt(cursor)) buffer.delete(sequence)
    }
    let next = BigInt(cursor) + BigInt(1)
    for (let event = buffer.get(next); event; event = buffer.get(next)) {
      buffer.delete(next)
      apply(event)
      next++
    }
  }

  async function snapshot() {
    const { data } = await axios.get<{ data: Snapshot }>(`${url}/snapshot`, config)
    if (controller.signal.aborted) return
    onSnapshot(data.data.messages)
    advance(data.data.cursor)
  }

  function arm(delay: number) {
    clearTimeout(timer)
    if (!document.hidden && !controller.signal.aborted && !revoked) timer = setTimeout(check, delay)
  }

  async function check() {
    if (document.hidden || controller.signal.aborted || revoked) return
    if (running) {
      rerun = true
      return
    }
    if (!subscribed && wsClient.isOpen()) {
      wsClient.joinRoom(roomId)
      arm(1000)
      return
    }
    clearTimeout(timer)
    running = true
    rerun = false
    try {
      if (cursor === undefined) await snapshot()
      else {
        let through: string | undefined
        do {
          const before: string | undefined = cursor
          const response: AxiosResponse<{ data: ReplayPage }> = await axios.get(`${url}/events`, {
            ...config,
            params: { after: cursor, through },
            validateStatus: (status) => status === 200 || status === 409,
          })
          if (controller.signal.aborted) return
          if (response.status === 409) {
            await snapshot()
            break
          }
          const page = response.data.data
          through = page.through
          for (const event of page.events) apply(event)
          if (cursor !== page.after || (before === cursor && cursor !== through)) {
            throw new Error("Incomplete room event page")
          }
        } while (!controller.signal.aborted && !document.hidden && cursor !== through)
      }
      if (controller.signal.aborted) return
      drain()
      failures = 0
      onResult()
    } catch (error) {
      if (controller.signal.aborted) return
      failures++
      if (axios.isAxiosError(error) && [401, 403, 404].includes(error.response?.status ?? 0)) revoked = true
      onResult(error)
    } finally {
      running = false
      arm(failures ? Math.min(60_000, 1000 * 2 ** failures) : rerun || buffer.size ? 0 : 30_000 + Math.random() * 15_000)
    }
  }

  const stopListening = wsClient.listen((type, raw) => {
    if (type === "open") {
      subscribed = false
      wsClient.joinRoom(roomId)
      arm(1000)
    }
    if (type === "close") {
      subscribed = false
      arm(2000)
    }
    if (!raw || typeof raw !== "object" || !("roomId" in raw) || raw.roomId !== roomId) return
    if (type === "error" && "code" in raw && raw.code === "FORBIDDEN") {
      revoked = true
      controller.abort()
      clearTimeout(timer)
      onSnapshot([])
      onResult(new Error("You are no longer a member of this room"))
      return true
    }
    if (type === "room_subscribed") {
      subscribed = true
      void check()
      return true
    }
    if (!messageEvents.has(type)) return
    if (!("sequence" in raw) || typeof raw.sequence !== "string" || !/^\d{1,19}$/.test(raw.sequence)) {
      return
    }
    const sequence = BigInt(raw.sequence)
    if (cursor !== undefined && sequence <= BigInt(cursor)) return true
    if (buffer.size >= 256) {
      buffer.clear()
      rerun = true
    }
    buffer.set(sequence, { type, payload: { ...raw, roomId, sequence: raw.sequence } })
    if (!running && !document.hidden) {
      drain()
      if (buffer.size) void check()
    }
    return true
  })

  function changeVisibility() {
    if (document.hidden) clearTimeout(timer)
    else void check()
  }
  document.addEventListener("visibilitychange", changeVisibility)
  void check()
  return () => {
    controller.abort()
    clearTimeout(timer)
    stopListening()
    document.removeEventListener("visibilitychange", changeVisibility)
  }
}
