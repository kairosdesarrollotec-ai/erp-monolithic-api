import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { UserActivityTrackerService } from '../../application/services/user-activity-tracker.service';

/**
 * Interceptor global o por módulo que registra la actividad y sesiones de uso
 * en solicitudes autenticadas (Fase 2, punto 5.1).
 */
@Injectable()
export class UserActivityInterceptor implements NestInterceptor {
  constructor(private readonly tracker: UserActivityTrackerService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const http = context.switchToHttp();
    const req = http.getRequest();

    return next.handle().pipe(
      tap(() => {
        // Ejecutar en segundo plano de manera no bloqueante
        void this.tracker.trackRequest(req);
      }),
    );
  }
}
