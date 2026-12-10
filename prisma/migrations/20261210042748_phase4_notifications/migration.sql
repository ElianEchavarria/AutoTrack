-- AlterTable
ALTER TABLE "User" ADD COLUMN     "lastDigestWeek" TEXT,
ADD COLUMN     "remindersEnabled" BOOLEAN NOT NULL DEFAULT true;
