import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockStoreState, mockWsJoinRoom, mockToast, mockToastInfo, mockToastError } = vi.hoisted(
  () => ({
    mockStoreState: {
      user: { id: 'u-1' },
      activeRoom: 'room-active',
      addMessage: vi.fn(),
      updateRoomLastMessage: vi.fn(),
      incrementRoomUnread: vi.fn(),
      removeMessage: vi.fn(),
      upsertRoom: vi.fn(),
      removeRoom: vi.fn(),
      clearMessages: vi.fn(),
      setActiveRoom: vi.fn(),
      setUserPresence: vi.fn(),
      setUserTyping: vi.fn(),
    },
    mockWsJoinRoom: vi.fn(),
    mockToast: vi.fn(),
    mockToastInfo: vi.fn(),
    mockToastError: vi.fn(),
  }),
);

vi.mock('@/stores/app-store', () => ({
  default: {
    getState: () => mockStoreState,
  },
}));

vi.mock('@/ws', () => ({
  wsClient: {
    joinRoom: mockWsJoinRoom,
  },
}));

vi.mock('sonner', () => ({
  toast: Object.assign(mockToast, {
    info: mockToastInfo,
    error: mockToastError,
  }),
}));

import { handlers } from '../handlers';

describe('web2.0 WebSocket handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStoreState.user = { id: 'u-1' };
    mockStoreState.activeRoom = 'room-active';
  });

  it('handles chat_message and increments unread when room is not active', () => {
    const payload = {
      id: '11111111-1111-4111-8111-111111111111',
      roomId: '22222222-2222-4222-8222-222222222222',
      sender: '33333333-3333-4333-8333-333333333333',
      text: 'Hello!',
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    handlers.chat_message!(payload);

    expect(mockStoreState.addMessage).toHaveBeenCalledWith(payload.roomId, expect.objectContaining({ id: payload.id }));
    expect(mockStoreState.updateRoomLastMessage).toHaveBeenCalledWith(
      payload.roomId,
      expect.objectContaining({ text: 'Hello!' }),
    );
    expect(mockStoreState.incrementRoomUnread).toHaveBeenCalledWith(payload.roomId);
  });

  it('does not increment unread for chat_message in the active room', () => {
    const activeId = '22222222-2222-4222-8222-222222222222';
    mockStoreState.activeRoom = activeId;

    handlers.chat_message!({
      id: '11111111-1111-4111-8111-111111111111',
      roomId: activeId,
      sender: '33333333-3333-4333-8333-333333333333',
      text: 'Active room msg',
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    expect(mockStoreState.addMessage).toHaveBeenCalledOnce();
    expect(mockStoreState.incrementRoomUnread).not.toHaveBeenCalled();
  });

  it('handles message_deleted', () => {
    const payload = {
      messageId: '11111111-1111-4111-8111-111111111111',
      roomId: '22222222-2222-4222-8222-222222222222',
    };

    handlers.message_deleted!(payload);
    expect(mockStoreState.removeMessage).toHaveBeenCalledWith(payload.roomId, payload.messageId);
  });

  it('handles notification by showing toast', () => {
    handlers.notification!({ title: 'New Mention', body: 'Alice mentioned you', timestamp: 1700000000 });
    expect(mockToast).toHaveBeenCalledWith('New Mention', {
      description: 'Alice mentioned you',
      position: 'top-center',
    });
  });

  it('handles room_deleted and clears activeRoom if it matches', () => {
    const roomId = '22222222-2222-4222-8222-222222222222';
    mockStoreState.activeRoom = roomId;

    handlers.room_deleted!({ roomId, roomName: 'design' });

    expect(mockStoreState.clearMessages).toHaveBeenCalledWith(roomId);
    expect(mockStoreState.removeRoom).toHaveBeenCalledWith(roomId);
    expect(mockStoreState.setActiveRoom).toHaveBeenCalledWith(null);
    expect(mockToastInfo).toHaveBeenCalledWith('Chat "design" has been deleted', {
      position: 'top-center',
    });
  });

  it('handles room_member_removed only when current user is the removed user', () => {
    const roomId = '22222222-2222-4222-8222-222222222222';
    const currentUserId = '44444444-4444-4444-8444-444444444444';
    const otherUserId = '55555555-5555-4555-8555-555555555555';
    mockStoreState.user = { id: currentUserId };
    mockStoreState.activeRoom = roomId;

    // Different user removed -> ignored
    handlers.room_member_removed!({
      roomId,
      removedUserId: otherUserId,
      removedUsername: 'other',
    });
    expect(mockStoreState.removeRoom).not.toHaveBeenCalled();

    // Current user removed -> cleaned up + toast
    handlers.room_member_removed!({
      roomId,
      removedUserId: currentUserId,
      removedUsername: 'me',
    });
    expect(mockStoreState.clearMessages).toHaveBeenCalledWith(roomId);
    expect(mockStoreState.removeRoom).toHaveBeenCalledWith(roomId);
    expect(mockStoreState.setActiveRoom).toHaveBeenCalledWith(null);
    expect(mockToastError).toHaveBeenCalledOnce();
  });

  it('handles presence_update and typing (ignoring self typing)', () => {
    const roomId = '22222222-2222-4222-8222-222222222222';
    const selfId = '11111111-1111-4111-8111-111111111111';
    const otherId = '33333333-3333-4333-8333-333333333333';
    mockStoreState.user = { id: selfId };

    handlers.presence_update!({ userId: otherId, status: 'online' });
    expect(mockStoreState.setUserPresence).toHaveBeenCalledWith(otherId, true);

    handlers.typing!({ roomId, userId: selfId, username: 'me', isTyping: true });
    expect(mockStoreState.setUserTyping).not.toHaveBeenCalled();

    handlers.typing!({ roomId, userId: otherId, username: 'bob', isTyping: true });
    expect(mockStoreState.setUserTyping).toHaveBeenCalledWith(
      roomId,
      { userId: otherId, username: 'bob' },
      true,
    );
  });
});
