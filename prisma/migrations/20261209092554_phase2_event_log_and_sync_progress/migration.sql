-- AlterEnum
ALTER TYPE "SyncStatus" ADD VALUE 'QUEUED';

-- AlterTable
ALTER TABLE "Event" DROP COLUMN "applied",
DROP COLUMN "fromStatus";

-- AlterTable
ALTER TABLE "GmailSync" ADD COLUMN     "backfillProcessed" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "backfillTotal" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Event_applicationId_emailId_key" ON "Event"("applicationId", "emailId");

