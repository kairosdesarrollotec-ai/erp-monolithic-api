import { ArrayNotEmpty, IsArray, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateTaskDto {
  @IsUUID('4', { message: 'companyId debe ser un UUID v4 válido.' })
  companyId!: string;

  @IsUUID('4', { message: 'branchId debe ser un UUID v4 válido.' })
  branchId!: string;

  @IsString({ message: 'El título debe ser una cadena de texto.' })
  @IsNotEmpty({ message: 'El título no puede estar vacío.' })
  @MaxLength(300, { message: 'El título no puede exceder los 300 caracteres.' })
  title!: string;

  @IsArray({ message: 'steps debe ser un arreglo de pasos.' })
  @ArrayNotEmpty({ message: 'El pendiente debe tener al menos un paso en el checklist.' })
  @IsString({ each: true, message: 'Cada paso debe ser una cadena de texto.' })
  steps!: string[];

  @IsOptional()
  @IsString({ message: 'dueDateLima debe ser una fecha en formato YYYY-MM-DD.' })
  dueDateLima?: string;
}
