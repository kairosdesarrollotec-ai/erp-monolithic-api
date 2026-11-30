-- AlterTable
ALTER TABLE "rental_contracts" ADD COLUMN     "correlative_number" VARCHAR(50),
ADD COLUMN     "is_voided" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "print_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "printed_at" TIMESTAMP(3),
ADD COLUMN     "printed_by" TEXT,
ADD COLUMN     "sequence_number" INTEGER,
ADD COLUMN     "void_reason" TEXT,
ADD COLUMN     "voided_at" TIMESTAMP(3),
ADD COLUMN     "voided_by" TEXT;

-- CreateTable
CREATE TABLE "branch_contract_sequences" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "last_number" INTEGER NOT NULL DEFAULT 0,
    "year" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_contract_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_print_logs" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "rental_id" TEXT NOT NULL,
    "contract_id" TEXT NOT NULL,
    "correlative_number" TEXT,
    "sequence_number" INTEGER,
    "print_type" VARCHAR(30) NOT NULL,
    "watermark" VARCHAR(50),
    "printed_by" TEXT NOT NULL,
    "printed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_print_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "branch_contract_sequences_company_id_branch_id_key" ON "branch_contract_sequences"("company_id", "branch_id");
