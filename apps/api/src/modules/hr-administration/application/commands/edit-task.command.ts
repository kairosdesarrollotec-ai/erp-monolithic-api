export interface StepToUpdateInput {
  id: string;
  text?: string;
  position?: number;
  isDone?: boolean;
}

export class EditTaskCommand {
  constructor(
    public readonly taskId: string,
    public readonly firebaseUid: string,
    public readonly companyId: string,
    public readonly branchId: string,
    public readonly expectedVersion: number,
    public readonly title?: string,
    public readonly dueDateLima?: string | null,
    public readonly stepsToAdd?: string[],
    public readonly stepsToRemove?: string[],
    public readonly stepsToUpdate?: StepToUpdateInput[],
  ) {}
}
