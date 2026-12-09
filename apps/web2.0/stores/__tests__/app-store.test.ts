import { describe, it, expect, beforeEach } from 'vitest';
import type { RoomRecord, UserRecord } from '@repo/validation';
import useAppStore, {
  getOtherParticipant,
  getRoomDisplayName,
  getRoomDisplayAvatar,
} from '../app-store';

const userAlice: UserRecord = {
  id: 'u-alice',
  email: 'alice@example.com',
  username: 'alice',
  name: 'Alice',
  bio: null,
  avatarUrl: 'https://example.com/alice.png',
  lastLogin: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const userBob: UserRecord = {
  id: 'u-bob',
  email: 'bob@example.com',
  username: 'bob',
  name: 'Bob',
  bio: null,
  avatarUrl: 'https://example.com/bob.png',
  lastLogin: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const directRoom: RoomRecord = {
  id: 'room-dm',
  type: 'DIRECT',
  name: 'DM',
  description: null,
  avatarUrl: null,
  creatorId: 'u-alice',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  creator: userAlice,
  members: [
    {
      id: 'm1',
      roomId: 'room-dm',
      userId: 'u-alice',
      role: 'MEMBER',
      createdAt: '2026-01-01T00:00:00.000Z',
      user: userAlice,
    },
    {
      id: 'm2',
      roomId: 'room-dm',
      userId: 'u-bob',
      role: 'MEMBER',
      createdAt: '2026-01-01T00:00:00.000Z',
      user: userBob,
    },
  ],
};

const groupRoom: RoomRecord = {
  id: 'room-grp',
  type: 'GROUP',
  name: 'design-chat',
  description: 'Designers',
  avatarUrl: 'https://example.com/grp.png',
  creatorId: 'u-alice',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  creator: userAlice,
  members: [],
};

describe('web2.0 app-store', () => {
  beforeEach(() => {
    useAppStore.getState().resetAppState();
  });

  describe('room presentation helpers', () => {
    it('resolves other participant, display name, and avatar for DIRECT and GROUP rooms', () => {
      expect(getOtherParticipant(directRoom, 'u-alice')?.id).toBe('u-bob');
      expect(getOtherParticipant(groupRoom, 'u-alice')).toBeNull();

      expect(getRoomDisplayName(directRoom, 'u-alice')).toBe('Bob');
      expect(getRoomDisplayName(groupRoom, 'u-alice')).toBe('design-chat');

      expect(getRoomDisplayAvatar(directRoom, 'u-alice')).toBe('https://example.com/bob.png');
      expect(getRoomDisplayAvatar(groupRoom, 'u-alice')).toBe('https://example.com/grp.png');
    });
  });

  describe('store actions', () => {
    it('hydrates user and rooms and selects first room when none active', () => {
      useAppStore.getState().hydrateUserState({
        user: userAlice,
        rooms: [directRoom, groupRoom],
      });

      const state = useAppStore.getState();
      expect(state.user?.id).toBe('u-alice');
      expect(state.rooms).toHaveLength(2);
      expect(state.activeRoom).toBe('room-dm');
    });

    it('adds, updates status, reconciles optimistic messages, and removes messages', () => {
      const store = useAppStore.getState();
      store.addMessage('room-grp', {
        id: 'temp-1',
        roomId: 'room-grp',
        sender: 'u-alice',
        text: 'Hello',
        createdAt: '2026-01-01T00:00:00.000Z',
        status: 'sending',
      });

      expect(useAppStore.getState().messages['room-grp']).toHaveLength(1);

      // Reconcile via setMessages with confirmed server message
      store.setMessages('room-grp', [
        {
          id: 'srv-1',
          roomId: 'room-grp',
          sender: 'u-alice',
          text: 'Hello',
          createdAt: '2026-01-01T00:00:00.500Z',
          status: 'sent',
        },
      ]);

      const msgs = useAppStore.getState().messages['room-grp'] ?? [];
      expect(msgs).toHaveLength(1);
      expect(msgs[0]?.id).toBe('srv-1');
      expect(msgs[0]?.status).toBe('sent');

      store.updateMessageStatus('room-grp', 'srv-1', 'failed');
      expect(useAppStore.getState().messages['room-grp']?.[0]?.status).toBe('failed');

      store.removeMessage('room-grp', 'srv-1');
      const afterDelete = useAppStore.getState().messages['room-grp'] ?? [];
      expect(afterDelete).toHaveLength(1);
      expect(afterDelete[0]?.isDeleted).toBe(true);
      expect(afterDelete[0]?.text).toBeUndefined();
    });

    it('tracks unread counts, pinning, and drafts per room', () => {
      const store = useAppStore.getState();
      store.setRooms([directRoom, groupRoom]);

      store.incrementRoomUnread('room-grp');
      store.incrementRoomUnread('room-grp');
      expect(useAppStore.getState().roomUiOptions['room-grp']?.unread).toBe(true);
      expect(useAppStore.getState().roomUiOptions['room-grp']?.unreadCount).toBe(2);

      store.clearRoomUnread('room-grp');
      expect(useAppStore.getState().roomUiOptions['room-grp']?.unread).toBe(false);
      expect(useAppStore.getState().roomUiOptions['room-grp']?.unreadCount).toBe(0);

      store.toggleRoomPinned('room-grp');
      expect(useAppStore.getState().roomUiOptions['room-grp']?.pinned).toBe(true);

      store.setRoomDraft('room-grp', 'draft text');
      expect(useAppStore.getState().drafts['room-grp']).toBe('draft text');
      store.clearRoomDraft('room-grp');
      expect(useAppStore.getState().drafts['room-grp']).toBeUndefined();
    });
  });
});
