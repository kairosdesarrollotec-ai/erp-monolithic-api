-- Duodécima tanda: Gastos de la empresa (HU-18), Expediente digital y Revisión previa de garantía (HU-21 / BR-DEV-GAR-001 a 008).
-- Escrita a mano (nunca `migrate dev`), aditiva y reversible con rollback.sql.

-- 1. Tabla de categorías de gastos operativos (especificación sección 1.3)
CREATE TABLE "expense_categories" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "operating_company_id" TEXT NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "group" VARCHAR(30) NOT NULL,
    "requires_vehicle" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" TEXT NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "expense_categories_company_code_key" ON "expense_categories"("operating_company_id", "code");
CREATE INDEX "expense_categories_company_active_idx" ON "expense_categories"("operating_company_id", "active");
CREATE INDEX "expense_categories_company_group_idx" ON "expense_categories"("operating_company_id", "group");

ALTER TABLE "expense_categories"
    ADD CONSTRAINT "expense_categories_id_company_key"
    UNIQUE ("id", "operating_company_id");

ALTER TABLE "expense_categories"
    ADD CONSTRAINT "expense_categories_group_chk"
    CHECK ("group" IN ('SERVICIOS_BASICOS', 'MANTENIMIENTO_VEHICULO', 'OTROS'));

ALTER TABLE "expense_categories"
    ADD CONSTRAINT "expense_categories_operating_company_id_organization_id_fkey"
    FOREIGN KEY ("operating_company_id", "organization_id")
    REFERENCES "companies"("id", "organization_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2. Tabla de gastos operativos generales (especificación sección 1.3)
CREATE TABLE "expenses" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "operating_company_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "expense_date" DATE NOT NULL,
    "amount" DECIMAL(10, 2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'PEN',
    "provider" VARCHAR(150),
    "description" TEXT NOT NULL,
    "vehicle_id" TEXT,
    "voucher_document_id" UUID NOT NULL,
    "voucher_file_type" VARCHAR(50),
    "payment_method" VARCHAR(20),
    "payment_operation_number" VARCHAR(60),
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "voided_at" TIMESTAMPTZ(6),
    "voided_by" VARCHAR(128),
    "void_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" VARCHAR(128) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" VARCHAR(128) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "expenses_company_expense_date_idx" ON "expenses"("operating_company_id", "expense_date" DESC);
CREATE INDEX "expenses_company_category_idx" ON "expenses"("operating_company_id", "category_id");
CREATE INDEX "expenses_company_vehicle_idx" ON "expenses"("operating_company_id", "vehicle_id");
CREATE INDEX "expenses_company_status_idx" ON "expenses"("operating_company_id", "status");

ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_status_chk"
    CHECK ("status" IN ('ACTIVE', 'VOIDED'));

ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_amount_chk"
    CHECK ("amount" > 0);

ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_currency_chk"
    CHECK ("currency" = 'PEN');

ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_void_coherence_chk"
    CHECK ("status" != 'VOIDED' OR ("voided_at" IS NOT NULL AND "voided_by" IS NOT NULL AND "void_reason" IS NOT NULL AND char_length("void_reason") >= 5));

ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_operating_company_id_organization_id_fkey"
    FOREIGN KEY ("operating_company_id", "organization_id")
    REFERENCES "companies"("id", "organization_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- voucher_document_id: UUID del comprobante gestionado vía GCS / storage; no existe tabla transversal 'documents' con PK uuid (mismo patrón que reservations.payment_voucher_document_id y rental_deposits.payment_voucher_document_id).

ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_category_id_operating_company_id_fkey"
    FOREIGN KEY ("category_id", "operating_company_id")
    REFERENCES "expense_categories"("id", "operating_company_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_branch_id_operating_company_id_fkey"
    FOREIGN KEY ("branch_id", "operating_company_id")
    REFERENCES "branches"("id", "company_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_vehicle_id_operating_company_id_fkey"
    FOREIGN KEY ("vehicle_id", "operating_company_id")
    REFERENCES "vehicles"("id", "operating_company_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. Tabla de revisión previa de garantía de devoluciones (especificación sección 3.2 / 3.5)
CREATE TABLE "deposit_reviews" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "operating_company_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "return_id" TEXT NOT NULL,
    "reception_complete" BOOLEAN NOT NULL DEFAULT false,
    "receipts_validated" BOOLEAN NOT NULL DEFAULT false,
    "evidence_complete" BOOLEAN NOT NULL DEFAULT false,
    "no_open_incidents" BOOLEAN NOT NULL DEFAULT false,
    "damages_resolved" BOOLEAN NOT NULL DEFAULT false,
    "manual_answers" JSONB NOT NULL DEFAULT '[]',
    "reviewed" BOOLEAN NOT NULL DEFAULT false,
    "reviewed_at" TIMESTAMPTZ(6),
    "reviewed_by" VARCHAR(128),
    "reviewer_name" VARCHAR(150),
    "can_release" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" VARCHAR(128) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" VARCHAR(128) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "deposit_reviews_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "deposit_reviews_return_id_key" ON "deposit_reviews"("return_id");

ALTER TABLE "deposit_reviews"
    ADD CONSTRAINT "deposit_reviews_operating_company_id_organization_id_fkey"
    FOREIGN KEY ("operating_company_id", "organization_id")
    REFERENCES "companies"("id", "organization_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "deposit_reviews"
    ADD CONSTRAINT "deposit_reviews_branch_id_operating_company_id_fkey"
    FOREIGN KEY ("branch_id", "operating_company_id")
    REFERENCES "branches"("id", "company_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "deposit_reviews"
    ADD CONSTRAINT "deposit_reviews_return_id_fkey"
    FOREIGN KEY ("return_id")
    REFERENCES "returns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. Tabla de deducciones manuales sobre la garantía (especificación sección 3.2 BR-DEV-GAR-006)
CREATE TABLE "deposit_manual_deductions" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "operating_company_id" TEXT NOT NULL,
    "return_id" TEXT NOT NULL,
    "review_id" TEXT,
    "type" VARCHAR(30) NOT NULL,
    "amount" DECIMAL(12, 2) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "registered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "registered_by" VARCHAR(128) NOT NULL,

    CONSTRAINT "deposit_manual_deductions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "deposit_manual_deductions_return_id_idx" ON "deposit_manual_deductions"("return_id");
CREATE INDEX "deposit_manual_deductions_company_type_idx" ON "deposit_manual_deductions"("operating_company_id", "type");

ALTER TABLE "deposit_manual_deductions"
    ADD CONSTRAINT "deposit_manual_deductions_type_chk"
    CHECK ("type" IN ('LIMPIEZA', 'LLANTA', 'OTROS'));

ALTER TABLE "deposit_manual_deductions"
    ADD CONSTRAINT "deposit_manual_deductions_amount_chk"
    CHECK ("amount" > 0);

ALTER TABLE "deposit_manual_deductions"
    ADD CONSTRAINT "deposit_manual_deductions_reason_chk"
    CHECK (char_length("reason") >= 3);

ALTER TABLE "deposit_manual_deductions"
    ADD CONSTRAINT "deposit_manual_deductions_operating_company_id_organization_id_fkey"
    FOREIGN KEY ("operating_company_id", "organization_id")
    REFERENCES "companies"("id", "organization_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "deposit_manual_deductions"
    ADD CONSTRAINT "deposit_manual_deductions_return_id_fkey"
    FOREIGN KEY ("return_id")
    REFERENCES "returns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "deposit_manual_deductions"
    ADD CONSTRAINT "deposit_manual_deductions_review_id_fkey"
    FOREIGN KEY ("review_id")
    REFERENCES "deposit_reviews"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
