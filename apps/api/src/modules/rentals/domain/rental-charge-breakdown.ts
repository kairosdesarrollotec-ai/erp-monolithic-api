import { roundMoney } from './rental-file-rules';

export type RentalChargeConcept = 'ALQUILER' | 'SERVICIO_CONDUCTOR' | 'RESERVA_APLICADA';

export interface RentalChargeBreakdownLine {
  concepto: RentalChargeConcept;
  label: string;
  dailyRate: number | null;
  days: number | null;
  subtotal: number;
  currency: string;
  registeredBy?: string | null;
  registeredAt?: string | null;
}

export interface RentalChargeBreakdown {
  currency: string;
  rentalSubtotal: number;
  companyDriverSubtotal: number;
  reservationCreditApplied: number;
  totalExpected: number;
  lines: RentalChargeBreakdownLine[];
  summaryText: string;
}

export interface RentalChargeBreakdownInput {
  currency?: string | null;
  rentalDailyRate: number;
  days: number;
  rentalSubtotal: number;
  companyDriver?: {
    dailyRate: number;
    days: number;
    subtotal: number;
    registeredBy?: string | null;
    registeredAt?: string | null;
  } | null;
  reservationCreditApplied?: number;
}

function currencySymbol(currency: string): string {
  return currency === 'USD' ? 'US$' : 'S/';
}

function formatAmount(amount: number, currency: string): string {
  return `${currencySymbol(currency)} ${roundMoney(amount).toFixed(2)}`;
}

/**
 * H-P1b (10-dic-2026): fuente única del desglose de cargos del alquiler.
 * Total = alquiler (tarifa × días) + servicio de conductor (tarifa diaria × días) − reserva aplicada.
 * Formato textual unificado para paso 3, diálogo de formalizar, contrato impreso, expediente,
 * Pagos recibidos y resumen del paso 5.
 */
export function buildRentalChargeBreakdown(input: RentalChargeBreakdownInput): RentalChargeBreakdown {
  const currency = input.currency === 'USD' ? 'USD' : 'PEN';
  const rentalSubtotal = roundMoney(Math.max(0, input.rentalSubtotal));
  const companyDriverSubtotal =
    input.companyDriver && input.companyDriver.subtotal > 0
      ? roundMoney(input.companyDriver.subtotal)
      : 0;
  const reservationCreditApplied = roundMoney(Math.max(0, input.reservationCreditApplied ?? 0));
  const totalExpected = roundMoney(Math.max(0, rentalSubtotal + companyDriverSubtotal - reservationCreditApplied));

  const lines: RentalChargeBreakdownLine[] = [
    {
      concepto: 'ALQUILER',
      label: `Alquiler (${formatAmount(input.rentalDailyRate, currency)} × ${input.days} ${input.days === 1 ? 'día' : 'días'})`,
      dailyRate: roundMoney(input.rentalDailyRate),
      days: input.days,
      subtotal: rentalSubtotal,
      currency,
    },
  ];

  const parts: string[] = [`Alquiler ${formatAmount(rentalSubtotal, currency)}`];

  if (input.companyDriver && companyDriverSubtotal > 0) {
    const driverDays = input.companyDriver.days;
    const dayWord = driverDays === 1 ? 'día' : 'días';
    lines.push({
      concepto: 'SERVICIO_CONDUCTOR',
      label: `Servicio de conductor (${formatAmount(input.companyDriver.dailyRate, currency)} × ${driverDays} ${dayWord})`,
      dailyRate: roundMoney(input.companyDriver.dailyRate),
      days: driverDays,
      subtotal: companyDriverSubtotal,
      currency,
      registeredBy: input.companyDriver.registeredBy ?? null,
      registeredAt: input.companyDriver.registeredAt ?? null,
    });
    parts.push(
      `Servicio de conductor ${formatAmount(companyDriverSubtotal, currency)} (${formatAmount(input.companyDriver.dailyRate, currency)} × ${driverDays} ${dayWord})`,
    );
  }

  if (reservationCreditApplied > 0) {
    lines.push({
      concepto: 'RESERVA_APLICADA',
      label: 'Reserva aplicada',
      dailyRate: null,
      days: null,
      subtotal: roundMoney(-reservationCreditApplied),
      currency,
    });
    parts.push(`Reserva aplicada − ${formatAmount(reservationCreditApplied, currency)}`);
  }

  parts.push(`Total cobrado ${formatAmount(totalExpected, currency)}`);

  return {
    currency,
    rentalSubtotal,
    companyDriverSubtotal,
    reservationCreditApplied,
    totalExpected,
    lines,
    summaryText: parts.join(' · '),
  };
}

export function formatBreakdownLinesSummary(
  lines: ReadonlyArray<RentalChargeBreakdownLine>,
  totalAmount?: number,
  currency = 'PEN',
): string {
  const parts: string[] = [];
  for (const line of lines) {
    const cur = line.currency || currency;
    if (line.concepto === 'ALQUILER') {
      parts.push(`Alquiler ${formatAmount(line.subtotal, cur)}`);
    } else if (line.concepto === 'SERVICIO_CONDUCTOR') {
      const days = line.days ?? 0;
      const dayWord = days === 1 ? 'día' : 'días';
      const detail =
        line.dailyRate !== null && days > 0
          ? ` (${formatAmount(line.dailyRate, cur)} × ${days} ${dayWord})`
          : '';
      parts.push(`Servicio de conductor ${formatAmount(line.subtotal, cur)}${detail}`);
    } else if (line.concepto === 'RESERVA_APLICADA') {
      parts.push(`Reserva aplicada − ${formatAmount(Math.abs(line.subtotal), cur)}`);
    }
  }
  const computedTotal =
    totalAmount !== undefined
      ? roundMoney(totalAmount)
      : roundMoney(lines.reduce((acc, l) => acc + l.subtotal, 0));
  parts.push(`Total cobrado ${formatAmount(computedTotal, currency)}`);
  return parts.join(' · ');
}
