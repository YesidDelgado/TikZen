/** Error con mensaje para la persona y código HTTP. */
export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
