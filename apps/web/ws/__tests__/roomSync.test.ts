import { afterEach, expect, it, vi } from "vitest"

const { get, joinRoom, listen } = vi.hoisted(() => ({ get: vi.fn(), joinRoom: vi.fn(), listen: vi.fn() }))
vi.mock("axios", () => ({ default: { get, isAxiosError: () => false } }))
vi.mock("@/ws", () => ({ wsClient: { joinRoom, listen, isOpen: () => true } }))
vi.mock("@/constants/apiUrls", () => ({ chatApiUrl: "/chat" }))
vi.mock("../handlers", () => ({ handlers: {} }))

import { syncActiveRoom } from "../roomSync"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("waits for room subscription and pauses periodic catch-up while hidden", async () => {
  vi.useFakeTimers()
  const page = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal("document", page)
  listen.mockReturnValue(() => {})
  get.mockResolvedValueOnce({ data: { data: { cursor: "5", messages: [] } } })
  get.mockResolvedValue({ status: 200, data: { data: { after: "5", through: "5", events: [] } } })
  const stop = syncActiveRoom({ roomId: "active", onCursor: vi.fn(), onSnapshot: vi.fn(), onResult: vi.fn() })
  expect(joinRoom).toHaveBeenCalledWith("active")
  expect(get).not.toHaveBeenCalled()
  const event = listen.mock.calls[0][0]
  event("room_subscribed", { roomId: "active" })
  await vi.advanceTimersByTimeAsync(0)
  expect(get.mock.calls[0][0]).toBe("/chat/rooms/active/snapshot")

  page.hidden = true
  page.dispatchEvent(new Event("visibilitychange"))
  await vi.advanceTimersByTimeAsync(60_000)
  expect(get).toHaveBeenCalledTimes(1)
  page.hidden = false
  page.dispatchEvent(new Event("visibilitychange"))
  await vi.advanceTimersByTimeAsync(0)
  expect(get.mock.calls[1][0]).toBe("/chat/rooms/active/events")
  stop()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(get).toHaveBeenCalledTimes(2)
})
