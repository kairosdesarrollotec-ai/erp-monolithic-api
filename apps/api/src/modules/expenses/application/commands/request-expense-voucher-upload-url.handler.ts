import { Injectable } from '@nestjs/common';
import { ExpenseVoucherStoragePort } from '../ports/expense-voucher-storage.port';
import { ExpenseAccessService } from '../services/expense-access.service';
import { RequestExpenseVoucherUploadUrlCommand } from './request-expense-voucher-upload-url.command';
import {
  EXPENSE_VOUCHER_ALLOWED_CONTENT_TYPES,
  MAX_EXPENSE_VOUCHER_BYTES,
} from '../../domain/expense.types';
import { InvalidExpenseVoucherError } from '../../domain/expense-errors';

@Injectable()
export class RequestExpenseVoucherUploadUrlHandler {
  constructor(
    private readonly accessService: ExpenseAccessService,
    private readonly voucherStorage: ExpenseVoucherStoragePort,
  ) {}

  async execute(command: RequestExpenseVoucherUploadUrlCommand): Promise<{
    documentId: string;
    uploadUrl: string;
    expiresAt: Date;
    headers: Record<string, string>;
  }> {
    const ctx = await this.accessService.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
      action: 'CREATE',
    });

    if (
      !(EXPENSE_VOUCHER_ALLOWED_CONTENT_TYPES as readonly string[]).includes(
        command.contentType,
      )
    ) {
      throw new InvalidExpenseVoucherError(
        `El tipo ${command.contentType} no está permitido. Solo se admite image/jpeg, image/png o application/pdf.`,
      );
    }

    if (typeof command.sizeBytes !== 'number' || command.sizeBytes <= 0) {
      throw new InvalidExpenseVoucherError('El tamaño del archivo debe ser mayor que cero.');
    }

    if (command.sizeBytes > MAX_EXPENSE_VOUCHER_BYTES) {
      throw new InvalidExpenseVoucherError(
        `El archivo supera el tamaño máximo permitido de 12 MB (recibido: ${command.sizeBytes} bytes).`,
      );
    }

    return this.voucherStorage.generateSignedUploadUrl({
      companyId: ctx.companyId,
      fileName: command.fileName,
      contentType: command.contentType,
      sizeBytes: command.sizeBytes,
    });
  }
}
