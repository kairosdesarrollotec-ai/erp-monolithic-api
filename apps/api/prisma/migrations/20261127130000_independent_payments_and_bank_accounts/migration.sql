-- AlterTable
ALTER TABLE "rental_deposits" ADD COLUMN     "destination_account_number" VARCHAR(40),
ADD COLUMN     "destination_bank_account_id" UUID,
ADD COLUMN     "destination_bank_name" VARCHAR(60);

-- AlterTable
ALTER TABLE "rentals" ADD COLUMN     "reservation_credit_target" VARCHAR(20) DEFAULT 'GUARANTEE';

-- CreateTable
CREATE TABLE "rental_payments" (
    "id" TEXT NOT NULL,
    "rental_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'PEN',
    "method" VARCHAR(20) NOT NULL,
    "operation_number" VARCHAR(60),
    "payer_name" VARCHAR(120),
    "payer_document_number" VARCHAR(30),
    "destination_bank_account_id" UUID,
    "destination_bank_name" VARCHAR(60),
    "destination_account_number" VARCHAR(40),
    "voucher_document_id" UUID,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PAID',
    "registered_by" TEXT NOT NULL,
    "registered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rental_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_bank_accounts" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "operating_company_id" TEXT NOT NULL,
    "bank_name" VARCHAR(60) NOT NULL,
    "account_number" VARCHAR(40) NOT NULL,
    "cci" VARCHAR(40),
    "currency" CHAR(3) NOT NULL DEFAULT 'PEN',
    "alias" VARCHAR(100),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rental_payments_rental_id_idx" ON "rental_payments"("rental_id");

-- CreateIndex
CREATE INDEX "company_bank_accounts_operating_company_id_active_idx" ON "company_bank_accounts"("operating_company_id", "active");

-- AddForeignKey
ALTER TABLE "rental_payments" ADD CONSTRAINT "rental_payments_rental_id_fkey" FOREIGN KEY ("rental_id") REFERENCES "rentals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_bank_accounts" ADD CONSTRAINT "company_bank_accounts_operating_company_id_organization_id_fkey" FOREIGN KEY ("operating_company_id", "organization_id") REFERENCES "companies"("id", "organization_id") ON DELETE RESTRICT ON UPDATE CASCADE;
