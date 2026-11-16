import {
  DomainBadRequestError,
  DomainConflictError,
  DomainForbiddenError,
  DomainNotFoundError,
} from '../../../common/domain/domain-errors';

export class TaskNotFoundError extends DomainNotFoundError {
  readonly code = 'TASK_NOT_FOUND';

  constructor(id?: string) {
    super(id ? `No se encontró el pendiente con ID ${id}.` : 'Pendiente no encontrado.');
  }
}

export class TaskStepNotFoundError extends DomainNotFoundError {
  readonly code = 'TASK_STEP_NOT_FOUND';

  constructor(id?: string) {
    super(id ? `No se encontró el paso del checklist con ID ${id}.` : 'Paso de checklist no encontrado.');
  }
}

export class TaskTitleRequiredError extends DomainBadRequestError {
  readonly code = 'TASK_TITLE_REQUIRED';

  constructor() {
    super('El título del pendiente es obligatorio y no puede estar vacío.');
  }
}

export class TaskStepsRequiredError extends DomainBadRequestError {
  readonly code = 'TASK_STEPS_REQUIRED';

  constructor() {
    super('El pendiente debe tener al menos un paso en el checklist (BR-ADP-PROP-01).');
  }
}

export class TaskStepTextRequiredError extends DomainBadRequestError {
  readonly code = 'TASK_STEP_TEXT_REQUIRED';

  constructor() {
    super('El texto de cada paso del checklist no puede estar vacío.');
  }
}

export class TaskDueDateInvalidError extends DomainBadRequestError {
  readonly code = 'TASK_DUE_DATE_INVALID';

  constructor() {
    super('La fecha límite del pendiente no es válida; debe tener el formato AAAA-MM-DD.');
  }
}

export class TaskDueDateGerenciaOnlyError extends DomainForbiddenError {
  readonly code = 'TASK_DUE_DATE_GERENCIA_ONLY';

  constructor() {
    super('Solo Gerencia puede fijar o modificar la fecha límite de un pendiente (BR-ADP-PROP-04).');
  }
}

export class TaskVersionConflictError extends DomainConflictError {
  readonly code = 'TASK_VERSION_CONFLICT';

  constructor(expected: number, actual: number) {
    super(`El pendiente fue modificado concurrentemente (versión esperada ${expected}, versión actual ${actual}).`);
  }
}

export class TaskForbiddenScopeError extends DomainForbiddenError {
  readonly code = 'FORBIDDEN_SCOPE';

  constructor() {
    super('No tiene acceso a los pendientes de esta empresa o sede (aislamiento multiempresa).');
  }
}

export class TaskCannotAccessOthersError extends DomainForbiddenError {
  readonly code = 'TASK_CANNOT_ACCESS_OTHERS';

  constructor() {
    super('No tiene permiso para ver o gestionar los pendientes de otro colaborador (BR-ADP-PROP-02/08).');
  }
}

export class TaskUncompleteStepGerenciaOnlyError extends DomainForbiddenError {
  readonly code = 'TASK_UNCOMPLETE_STEP_GERENCIA_ONLY';

  constructor() {
    super('Solo Gerencia puede desmarcar un paso de checklist previamente completado.');
  }
}

export class TaskCannotEditOrDeleteError extends DomainForbiddenError {
  readonly code = 'TASK_CANNOT_EDIT_OR_DELETE';

  constructor() {
    super('El colaborador solo puede marcar pasos; editar y borrar pendientes es exclusivo de Gerencia (BR-ADP-PROP-06).');
  }
}
