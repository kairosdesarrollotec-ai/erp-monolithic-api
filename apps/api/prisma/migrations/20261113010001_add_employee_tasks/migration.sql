-- CreateEnum
CREATE TYPE "EmployeeTaskStatus" AS ENUM ('PENDIENTE', 'HECHO');

-- CreateTable
CREATE TABLE "employee_tasks" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "operating_company_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "status" "EmployeeTaskStatus" NOT NULL DEFAULT 'PENDIENTE',
    "due_date_lima" DATE,
    "overdue_notified_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "created_by" VARCHAR(128) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_task_steps" (
    "id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "done_at" TIMESTAMP(3),
    "done_by" VARCHAR(128),
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_task_steps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_tasks_employee_status_idx" ON "employee_tasks"("employee_id", "status");

-- CreateIndex
CREATE INDEX "employee_tasks_scope_status_idx" ON "employee_tasks"("organization_id", "operating_company_id", "branch_id", "status");

-- CreateIndex
CREATE INDEX "employee_tasks_status_due_date_idx" ON "employee_tasks"("status", "due_date_lima");

-- CreateIndex
CREATE INDEX "employee_task_steps_task_pos_idx" ON "employee_task_steps"("task_id", "position");

-- AddForeignKey
ALTER TABLE "employee_tasks" ADD CONSTRAINT "employee_tasks_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_task_steps" ADD CONSTRAINT "employee_task_steps_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "employee_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
