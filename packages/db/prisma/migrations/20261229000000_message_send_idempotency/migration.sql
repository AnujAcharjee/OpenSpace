ALTER TABLE "ChatMessage"
    ADD COLUMN "clientMessageId" UUID,
    ADD COLUMN "requestFingerprint" TEXT;

CREATE UNIQUE INDEX "ChatMessage_roomId_userId_clientMessageId_key"
    ON "ChatMessage"("roomId", "userId", "clientMessageId");
