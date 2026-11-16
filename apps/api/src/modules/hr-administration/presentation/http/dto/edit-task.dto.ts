import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class StepToUpdateDto {
  @IsUUID('4', { message: 'El id del paso debe ser un UUID v4 válido.' })
  id!: string;

  @IsOptional()
  @IsString({ message: 'El texto del paso debe ser una cadena.' })
  @MaxLength(500, { message: 'El texto del paso no puede exceder los 500 caracteres.' })
  text?: string;

  @IsOptional()
  @IsInt({ message: 'La posición debe ser un número entero.' })
  position?: number;

  @IsOptional()
  @IsBoolean({ message: 'isDone debe ser booleano.' })
  isDone?: boolean;
}

export class EditTaskDto {
  @IsUUID('4', { message: 'companyId debe ser un UUID v4 válido.' })
  companyId!: string;

  @IsUUID('4', { message: 'branchId debe ser un UUID v4 válido.' })
  branchId!: string;

  @IsOptional()
  @IsString({ message: 'El título debe ser una cadena de texto.' })
  @MaxLength(300, { message: 'El título no puede exceder los 300 caracteres.' })
  title?: string;

  @IsOptional()
  dueDateLima?: string | null;

  @IsOptional()
  @IsArray({ message: 'stepsToAdd debe ser un arreglo de cadenas.' })
  @IsString({ each: true, message: 'Cada paso agregado debe ser una cadena de texto.' })
  stepsToAdd?: string[];

  @IsOptional()
  @IsArray({ message: 'stepsToRemove debe ser un arreglo de IDs.' })
  @IsUUID('4', { each: true, message: 'Cada ID en stepsToRemove debe ser un UUID v4.' })
  stepsToRemove?: string[];

  @IsOptional()
  @IsArray({ message: 'stepsToUpdate debe ser un arreglo.' })
  @ValidateNested({ each: true })
  @Type(() => StepToUpdateDto)
  stepsToUpdate?: StepToUpdateDto[];
}
