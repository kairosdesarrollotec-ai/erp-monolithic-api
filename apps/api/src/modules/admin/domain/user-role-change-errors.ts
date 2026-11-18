import {
  DomainConflictError,
  DomainForbiddenError,
  DomainNotFoundError,
  DomainServiceUnavailableError,
} from '../../../common/domain/domain-errors';

/** 404: la asignacion no existe o no pertenece a la organizacion del administrador (IDOR: no se distingue). */
export class RoleChangeAssignmentNotFoundError extends DomainNotFoundError {
  readonly code = 'ASSIGNMENT_NOT_FOUND';

  constructor() {
    super('La asignacion del usuario no existe en la organizacion.');
  }
}

/** 403: nadie puede cambiarse su propio rol (evita auto-escalada de privilegios). */
export class CannotChangeOwnRoleError extends DomainForbiddenError {
  readonly code = 'CANNOT_CHANGE_OWN_ROLE';

  constructor() {
    super('No puedes cambiar tu propio rol. Pide a otra persona autorizada que lo haga.');
  }
}

/** 403: Gerencia solo cambia roles de usuarios de su propia sede. */
export class RoleChangeOutOfScopeError extends DomainForbiddenError {
  readonly code = 'ROLE_CHANGE_OUT_OF_SCOPE';

  constructor() {
    super('Solo puedes cambiar el rol de usuarios de tu propia sede.');
  }
}

/** 403: asignar o quitar el rol de Administrador de Plataforma solo lo puede hacer otro Administrador de Plataforma. */
export class PlatformAdminRoleRestrictedError extends DomainForbiddenError {
  readonly code = 'PLATFORM_ADMIN_ROLE_RESTRICTED';

  constructor() {
    super('Solo un Administrador de Plataforma puede asignar o quitar el rol de Administrador de Plataforma.');
  }
}

/** 409: la asignacion esta dada de baja; primero hay que reactivarla. */
export class RoleChangeAssignmentInactiveError extends DomainConflictError {
  readonly code = 'ASSIGNMENT_INACTIVE';

  constructor() {
    super('La asignacion del usuario esta dada de baja: reactivala antes de cambiar su rol.');
  }
}

/** 409: el rol nuevo es el mismo que ya tiene. */
export class RoleUnchangedError extends DomainConflictError {
  readonly code = 'ROLE_UNCHANGED';

  constructor() {
    super('El usuario ya tiene ese rol.');
  }
}

/** 409: la operacion dejaria a la organizacion sin ningun Administrador de Plataforma. */
export class LastPlatformAdminError extends DomainConflictError {
  readonly code = 'LAST_PLATFORM_ADMIN';

  constructor() {
    super('No se puede cambiar el rol: es el ultimo Administrador de Plataforma de la organizacion.');
  }
}

/** 403 (BR-ADM-PROP-05): un administrador no puede reiniciar su propio autenticador. */
export class CannotResetOwnMfaError extends DomainForbiddenError {
  readonly code = 'CANNOT_RESET_OWN_MFA';

  constructor() {
    super('No puedes reiniciar tu propio autenticador. Pide a otra persona autorizada que lo haga.');
  }
}

/** 403: quien no es Administrador de Plataforma solo reinicia el autenticador de usuarios de sedes donde tiene asignacion vigente. */
export class MfaResetOutOfScopeError extends DomainForbiddenError {
  readonly code = 'MFA_RESET_OUT_OF_SCOPE';

  constructor() {
    super('Solo puedes reiniciar el autenticador de usuarios de una sede donde tengas asignacion vigente.');
  }
}

/** 409: la asignacion esta dada de baja; primero hay que reactivarla. */
export class MfaResetAssignmentInactiveError extends DomainConflictError {
  readonly code = 'ASSIGNMENT_INACTIVE';

  constructor() {
    super('La asignacion del usuario esta dada de baja: reactivala antes de reiniciar su autenticador.');
  }
}

/** 503: fallo al limpiar factores o revocar sesiones en Firebase antes de tocar la base de datos. */
export class MfaResetIdentityProviderError extends DomainServiceUnavailableError {
  readonly code = 'MFA_RESET_IDENTITY_PROVIDER_FAILED';

  constructor() {
    super('No se pudo reiniciar el autenticador en el proveedor de identidad. Vuelve a intentarlo en unos segundos.');
  }
}

/** 503: Firebase tuvo exito pero fallo el registro en la base; indica al administrador que reintente (operacion idempotente). */
export class MfaResetPersistenceFailedError extends DomainServiceUnavailableError {
  readonly code = 'MFA_RESET_PERSISTENCE_FAILED';

  constructor() {
    super(
      'Se limpio el autenticador en el proveedor de identidad, pero no se pudo completar el registro en el sistema. Vuelve a intentarlo para finalizar el reinicio.',
    );
  }
}
