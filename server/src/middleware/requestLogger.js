import pino from "pino";
import pinoHttp from "pino-http";

export function createLogger(nodeEnv = "development") {
  return pino({ level: nodeEnv === "test" ? "silent" : "info" });
}

export function createRequestLogger(logger) {
  return pinoHttp({
    logger,
    serializers: {
      req(request) {
        return {
          id: request.id,
          method: request.method,
          url: request.url.split("?")[0],
          remoteAddress: request.socket?.remoteAddress,
        };
      },
      res(response) {
        return { statusCode: response.statusCode };
      },
    },
  });
}
