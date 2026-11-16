import {
  DomainBadRequestError,
  DomainConflictError,
  DomainNotFoundError,
  DomainPreconditionError,
  DomainPreconditionRequiredError,
  DomainServiceUnavailableError,
  DomainUnprocessableError,
} from '../../../common/domain/domain-errors';

export class ExpenseNotFoundError extends DomainNotFoundError {
  readonly code = 'EXPENSE_NOT_FOUND';
  constructor(id?: string) {
    super(id ? `Gasto ${id} no encontrado.` : 'Gasto no encontrado.');
  }
}

export class ExpenseCategoryNotFoundError extends DomainNotFoundError {
  readonly code = 'EXPENSE_CATEGORY_NOT_FOUND';
  constructor(id?: string) {
    super(id ? `Categoría de gasto ${id} no encontrada.` : 'Categoría de gasto no encontrada.');
  }
}

export class ExpenseVehicleNotFoundError extends DomainNotFoundError {
  readonly code = 'EXPENSE_VEHICLE_NOT_FOUND';
  constructor(id?: string) {
    super(id ? `Vehículo ${id} no encontrado en la empresa.` : 'Vehículo no encontrado en la empresa.');
  }
}

export class ExpenseCategoryCodeAlreadyExistsError extends DomainConflictError {
  readonly code = 'EXPENSE_CATEGORY_CODE_ALREADY_EXISTS';
  constructor(code: string) {
    super(`El código de categoría «${code}» ya existe en la empresa.`);
  }
}

export class ExpenseAlreadyVoidedError extends DomainConflictError {
  readonly code = 'EXPENSE_ALREADY_VOIDED';
  constructor() {
    super('El gasto ya fue anulado previamente.');
  }
}

export class ExpenseVersionConflictError extends DomainPreconditionError {
  readonly code = 'VERSION_CONFLICT';
  constructor() {
    super('La versión provista en If-Match no coincide con la versión actual del gasto.');
  }
}

export class ExpensePreconditionRequiredError extends DomainPreconditionRequiredError {
  readonly code = 'PRECONDITION_REQUIRED';
  constructor() {
    super('Se requiere la cabecera If-Match con la versión actual del gasto.');
  }
}

export class ExpenseFutureDateError extends DomainUnprocessableError {
  readonly code = 'EXPENSE_FUTURE_DATE';
  constructor(expenseDate: string, today: string) {
    super(`La fecha del gasto (${expenseDate}) no puede ser posterior a hoy (${today}, America/Lima).`);
  }
}

export class ExpenseRequiredVehicleMissingError extends DomainUnprocessableError {
  readonly code = 'EXPENSE_REQUIRED_VEHICLE_MISSING';
  constructor() {
    super('Las categorías de mantenimiento de vehículo exigen seleccionar un vehículo.');
  }
}

export class ExpenseVoucherRequiredError extends DomainUnprocessableError {
  readonly code = 'EXPENSE_VOUCHER_REQUIRED';
  constructor() {
    super('El comprobante o voucher es obligatorio.');
  }
}

export class ExpenseCategoryInactiveError extends DomainUnprocessableError {
  readonly code = 'EXPENSE_CATEGORY_INACTIVE';
  constructor(categoryName?: string) {
    super(categoryName ? `La categoría «${categoryName}» está inactiva y no admite nuevos gastos.` : 'La categoría está inactiva y no admite nuevos gastos.');
  }
}

export class ExpenseInvalidAmountError extends DomainBadRequestError {
  readonly code = 'EXPENSE_INVALID_AMOUNT';
  constructor() {
    super('El monto del gasto debe ser mayor que cero.');
  }
}

export class ExpenseVoidReasonInvalidError extends DomainBadRequestError {
  readonly code = 'EXPENSE_VOID_REASON_INVALID';
  constructor() {
    super('El motivo de anulación debe tener al menos 5 caracteres.');
  }
}

export class ExpenseVoucherNotFoundError extends DomainUnprocessableError {
  readonly code = 'EXPENSE_VOUCHER_NOT_FOUND';
  constructor(message = 'El comprobante indicado no existe en el almacenamiento de esta empresa.') {
    super(message);
  }
}

export class InvalidExpenseVoucherError extends DomainUnprocessableError {
  readonly code = 'INVALID_EXPENSE_VOUCHER';
  constructor(message: string) {
    super(message);
  }
}

export class ExpenseStorageUnavailableError extends DomainServiceUnavailableError {
  readonly code = 'EXPENSE_STORAGE_UNAVAILABLE';
  constructor(message = 'El servicio de almacenamiento de comprobantes no está configurado ni disponible.') {
    super(message);
  }
}

export class ExpenseStorageVerificationError extends DomainServiceUnavailableError {
  readonly code = 'EXPENSE_STORAGE_VERIFICATION_FAILED';
  constructor(message = 'No se pudo verificar el comprobante en el servicio de almacenamiento.', cause?: unknown) {
    const detail = cause instanceof Error ? `${message} (${cause.message})` : message;
    super(detail);
  }
}
