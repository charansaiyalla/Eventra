import type {
  ApiErrorBody,
  ApiErrorResponse,
  ApiSuccessResponse,
  PaginationMeta,
} from '@eventra/shared';
import type { Request, Response } from 'express';

interface SuccessOptions<TData> {
  data: TData;
  message?: string;
  statusCode?: number;
  /** Only for list endpoints. */
  pagination?: PaginationMeta;
}

/** Sends the standard success envelope. */
export function sendSuccess<TData>(
  req: Request,
  res: Response,
  {
    data,
    message = 'Request completed successfully',
    statusCode = 200,
    pagination,
  }: SuccessOptions<TData>,
): void {
  const body: ApiSuccessResponse<TData> = {
    success: true,
    message,
    data,
    meta: { requestId: req.requestId, ...(pagination && { pagination }) },
  };
  res.status(statusCode).json(body);
}

/** Builds the standard error envelope. Used only by the error middleware. */
export function buildErrorResponse(
  req: Request,
  message: string,
  error: ApiErrorBody,
): ApiErrorResponse {
  return {
    success: false,
    message,
    error,
    meta: { requestId: req.requestId },
  };
}
