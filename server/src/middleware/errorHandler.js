export function createErrorHandler(logger) {
  return function errorHandler(error, request, response, next) {
    if (response.headersSent) return next(error);

    logger.error({ err: error, requestId: request.id }, "Request failed");

    const statusCode = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;
    const payload = statusCode === 413
      ? { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" }
      : statusCode < 500
        ? { code: "BAD_REQUEST", message: "The request could not be processed" }
        : { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" };

    return response.status(statusCode).json({ error: payload });
  };
}
