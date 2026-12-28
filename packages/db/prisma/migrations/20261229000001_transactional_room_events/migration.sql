ALTER TABLE "ChatRoom"
    ADD COLUMN "eventSequence" BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN "replayWatermark" BIGINT NOT NULL DEFAULT 0;

CREATE TABLE "RoomEvent" (
    "roomId" TEXT NOT NULL,
    "sequence" BIGINT NOT NULL,
    "messageId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseId" UUID,
    CONSTRAINT "RoomEvent_pkey" PRIMARY KEY ("roomId", "sequence"),
    CONSTRAINT "RoomEvent_roomId_fkey" FOREIGN KEY ("roomId")
        REFERENCES "ChatRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "RoomEvent_publishedAt_nextAttemptAt_idx"
    ON "RoomEvent"("publishedAt", "nextAttemptAt");

-- Capture every durable message write, including system messages inserted in bulk.
CREATE FUNCTION capture_room_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    room_sequence BIGINT;
    event_type TEXT;
    event_payload JSONB;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD."isDeleted" OR (
            NEW."isDeleted" = OLD."isDeleted"
            AND NEW."text" = OLD."text"
            AND NEW."attachments" IS NOT DISTINCT FROM OLD."attachments"
        ) THEN
            RETURN NEW;
        END IF;
    END IF;

    IF NEW."isDeleted" THEN
        event_type := 'message_deleted';
        event_payload := jsonb_build_object('messageId', NEW.id, 'roomId', NEW."roomId");
    ELSE
        event_type := CASE WHEN TG_OP = 'INSERT' THEN 'chat_message' ELSE 'message_updated' END;
        SELECT jsonb_strip_nulls(jsonb_build_object(
            'id', NEW.id,
            'roomId', NEW."roomId",
            'sender', NEW."userId",
            'text', NULLIF(NEW."text", ''),
            'attachments', CASE WHEN jsonb_typeof(NEW.attachments) = 'string'
                THEN NEW.attachments #>> '{}' ELSE NEW.attachments::text END,
            'parentId', NEW."parentId",
            'parent', CASE WHEN parent.id IS NOT NULL THEN jsonb_build_object(
                'id', parent.id,
                'text', CASE WHEN NOT parent."isDeleted" THEN NULLIF(parent."text", '') END,
                'senderUsername', COALESCE(parent_author.username, 'Unknown'),
                'isDeleted', parent."isDeleted"
            ) END,
            'createdAt', to_char(NEW."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updatedAt', to_char(NEW."updatedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'senderUsername', COALESCE(author.username, 'Unknown'),
            'senderAvatarUrl', author."avatarUrl",
            'type', NEW."type"
        )) INTO event_payload
        FROM "User" author
        LEFT JOIN "ChatMessage" parent ON parent.id = NEW."parentId"
        LEFT JOIN "User" parent_author ON parent_author.id = parent."userId"
        WHERE author.id = NEW."userId";
    END IF;

    UPDATE "ChatRoom" SET "eventSequence" = "eventSequence" + 1
        WHERE id = NEW."roomId" RETURNING "eventSequence" INTO room_sequence;

    INSERT INTO "RoomEvent" ("roomId", "sequence", "messageId", "type", "payload")
        VALUES (NEW."roomId", room_sequence, NEW.id, event_type, event_payload);
    RETURN NEW;
END;
$$;

CREATE TRIGGER chat_message_room_event
    AFTER INSERT OR UPDATE OF "text", "attachments", "isDeleted" ON "ChatMessage"
    FOR EACH ROW EXECUTE FUNCTION capture_room_event();
