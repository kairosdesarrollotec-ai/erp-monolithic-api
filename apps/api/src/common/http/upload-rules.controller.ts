import { Controller, Get } from '@nestjs/common';
import { getUploadRulesCatalog, type UploadRuleCategory, type UploadRuleDefinition } from '../domain/upload-rules';

export interface UploadRulesResponse {
  rules: Record<UploadRuleCategory, UploadRuleDefinition>;
}

/**
 * Bloque B (15-dic-2026): fuente única de reglas de subida (formatos, peso máximo y duración)
 * para que cada botón/zona de carga en la web muestre exactamente lo que valida el servidor.
 */
@Controller('upload-rules')
export class UploadRulesController {
  @Get()
  getAll(): UploadRulesResponse {
    return { rules: getUploadRulesCatalog() };
  }
}
